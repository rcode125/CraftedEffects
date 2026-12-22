import { EntityDamageCause, system, world } from "@minecraft/server";
import { relicConfig, relicKey } from "./config.js";
import { registeredSerial, serialOf } from "./registry.js";
import { isInAutoMace, startAutoMace } from "./automace.js";
import { BUBBLE_FX, SHIELD_DOME, SWORD_FX, moveFx, removeFx, spawnFx } from "./fx.js";
import { protect } from "./protection.js";
import { distance, isValidTarget, knockbackScale, lookedAtOrNearest, nearbyTargets, normalize } from "./targets.js";

const cooldowns = new Map(); // "playerId:relicKey" -> tick when ready again

// Tuning values.
// Dash like a riptide trident: one strong push in the view direction. Vertical 2.55 was
// measured in GameTests as ~30 blocks; horizontally air drag gives roughly 11x the start speed.
const DASH_HORIZONTAL = 2.7;
const DASH_VERTICAL = 2.55;
const DASH_LIFT = 0.25; // a little lift so a flat dash does not scrape along the ground
const RING_MAX_RADIUS = 10;
const RING_DAMAGE = 10; // 5 hearts; "magic" ignores armour, so it is 3 hearts even through full netherite
const RING_SWORDS = 12;
const FORTRESS_TICKS = 60; // 3 seconds
const FORTRESS_POWER = 6; // end crystal
const FORTRESS_HARD_RADIUS = 4;
const HARD_BLOCKS = new Set(["minecraft:bedrock", "minecraft:obsidian", "minecraft:crying_obsidian"]);
const COMET_COUNT = 8;
const COMET_RING_RADIUS = 6;
const COMET_HEIGHT = 10;
const COMET_POWER = 4;
const COMET_DAMAGE = 8; // 4 extra hearts for everything near the impact
const COMET_DAMAGE_RADIUS = 4;
const AEGIS_RADIUS = 3.5; // must match the dome model (scripts/generate_content.py: 56 pixels)
const AEGIS_CENTER_HEIGHT = 0.75; // the dome is centred 12 pixels above the feet
const AEGIS_WALL_GAP = 0.6; // enemies are set this far outside the wall
const AEGIS_TOUCH_DAMAGE = 4; // 2 hearts when an enemy touches the shield
const AEGIS_TOUCH_PUSH = 2.2; // thrown back about 8 blocks
const AEGIS_TOUCH_EVERY = 10; // ticks between two contact hits on the same enemy
const AEGIS_TICKS = 200; // 10 seconds
const AEGIS_FINAL_RADIUS = 10;
const AEGIS_FINAL_PUSH = 4.5; // about 20 blocks
const BUBBLE_TICKS = 200; // 10 seconds
const BUBBLE_DAMAGE = 4; // 2 hearts per second
const BUBBLE_REACH = 13; // normal reach + 10
const BUBBLE_HIT_DAMAGE = 8; // 4 hearts per hit of the owner into the bubble
const BUBBLE_HIT_EVERY = 8; // ticks between two hits into the bubble
const BUBBLE_RISE = 1.5; // blocks the bubble floats up (low enough for no fall damage afterwards)
const BUBBLE_RISE_TICKS = 60;
const BUBBLE_SWAY = 0.25; // blocks it drifts to each side

const shields = new Map(); // player id -> tick when the shield ends
const bubbles = new Map(); // trapped entity id -> { ownerId, until }
let bubbleHit = false; // true while the owner's hit into the bubble is dealt

function playSound(player, sound, location = player.location) {
  try {
    player.dimension.playSound(sound, location);
  } catch {
    // Sound not available on this version - not important.
  }
}

function particle(dimension, name, location) {
  try {
    dimension.spawnParticle(name, location);
  } catch {
    // Particle not available or chunk not loaded - not important.
  }
}

function pushAway(from, entity, strength, lift) {
  const away = normalize({ x: entity.location.x - from.x, y: 0, z: entity.location.z - from.z });
  entity.applyKnockback({ x: away.x * strength, z: away.z * strength }, lift);
}

function horizontalDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Runs `step(tick)` every `every` ticks until it has run `total` ticks or returns false. */
function repeat(total, every, step) {
  let elapsed = 0;
  const id = system.runInterval(() => {
    elapsed += every;
    let keepGoing = false;
    try {
      keepGoing = step(elapsed) !== false;
    } catch (error) {
      console.warn(`[CraftedEffects] Angriff abgebrochen: ${error}`);
    }
    if (!keepGoing || elapsed >= total) system.clearRun(id);
  }, every);
}

// ---------------------------------------------------------------- comets

// Comets are simulated by the script (vanilla fireballs cannot be spawned by scripts):
// a burning point falls a little faster every tick and explodes on the first block or creature.
const COMET_MAX_TICKS = 80;

function launchComet(owner, start) {
  const dimension = owner.dimension;
  const position = { ...start };
  let speed = 0.4;
  repeat(COMET_MAX_TICKS, 1, () => {
    speed = Math.min(1.5, speed + 0.1);
    const steps = Math.ceil(speed / 0.5); // check every half block so fast comets do not skip blocks
    for (let i = 0; i < steps; i++) {
      position.y -= speed / steps;
      particle(dimension, "minecraft:basic_flame_particle", position);
      particle(dimension, "minecraft:lava_particle", position);
      const block = dimension.getBlock(position);
      if (!block) return false; // left the loaded world
      const hitCreature = dimension
        .getEntities({ location: position, maxDistance: 1.5 })
        .some((entity) => entity.id !== owner.id && entity.getComponent("minecraft:health"));
      if (!block.isAir || hitCreature) {
        cometImpact(owner, dimension, { ...position }, block.isAir ? block : block.above());
        return false;
      }
    }
    return true;
  });
}

function cometImpact(owner, dimension, location, lavaBlock) {
  if (owner.isValid) {
    protect(owner, "explosion", 40);
    protect(owner, "fire", 200);
  }
  // No "source": protect() already keeps the owner safe, and passing the player fails for some player types.
  dimension.createExplosion(location, COMET_POWER, { breaksBlocks: true, causesFire: false });
  // Extra damage on top of the explosion, so the comets hit harder without destroying more blocks.
  if (owner.isValid) {
    for (const target of dimension.getEntities({ location, maxDistance: COMET_DAMAGE_RADIUS })) {
      if (!isValidTarget(owner, target)) continue;
      try {
        target.applyDamage(COMET_DAMAGE, { cause: EntityDamageCause.magic, damagingEntity: owner });
        target.setOnFire(4, true);
      } catch {
        // Target just died - not important.
      }
    }
  }
  // Lava where the comet struck (the explosion may have cleared the spot). On Bedrock
  // "minecraft:lava" is still lava that never spreads; "flowing_lava" is a source block that flows.
  for (const block of [lavaBlock, dimension.getBlock(location), lavaBlock?.below()]) {
    if (block?.isValid && block.isAir) {
      const { x, y, z } = block.location;
      try {
        dimension.runCommand(`setblock ${x} ${y} ${z} flowing_lava`);
      } catch {
        block.setType("minecraft:flowing_lava");
      }
      break;
    }
  }
}

/** Obsidian and bedrock survive explosions; the fortress removes them as well (even the world floor). */
function breakHardBlocks(dimension, center, radius) {
  const r = Math.ceil(radius);
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        if (dx * dx + dy * dy + dz * dz > radius * radius) continue;
        const location = { x: Math.floor(center.x) + dx, y: Math.floor(center.y) + dy, z: Math.floor(center.z) + dz };
        if (location.y < dimension.heightRange.min || location.y >= dimension.heightRange.max) continue;
        const block = dimension.getBlock(location);
        if (block && HARD_BLOCKS.has(block.typeId)) block.setType("minecraft:air");
      }
    }
  }
}

/** Where the floating bubble is after `tick` ticks: slowly up, drifting around a little. */
function bubblePosition(start, tick) {
  const risen = Math.min(1, tick / BUBBLE_RISE_TICKS);
  return {
    x: start.x + Math.sin(tick * 0.09) * BUBBLE_SWAY * risen,
    y: start.y + BUBBLE_RISE * Math.sin((risen * Math.PI) / 2) + Math.sin(tick * 0.13) * 0.12 * risen,
    z: start.z + Math.sin(tick * 0.07) * BUBBLE_SWAY * risen,
  };
}

/** The blocks a trapped creature (as big as a player) touches at this position. */
function bodyBlocks(at) {
  const blocks = new Map();
  for (const dx of [-0.35, 0.35]) {
    for (const dz of [-0.35, 0.35]) {
      for (const dy of [0, 1, 1.9]) {
        const spot = { x: Math.floor(at.x + dx), y: Math.floor(at.y + dy), z: Math.floor(at.z + dz) };
        blocks.set(`${spot.x},${spot.y},${spot.z}`, spot);
      }
    }
  }
  return blocks;
}

function bubbleParticles(dimension, center, tick) {
  const points = 14;
  for (let i = 0; i < points; i++) {
    const theta = (i / points) * Math.PI * 2 + tick * 0.1;
    for (const phi of [0.5, 1.2, 1.9, 2.6]) {
      particle(dimension, "minecraft:basic_bubble_particle", {
        x: center.x + Math.cos(theta) * Math.sin(phi) * 1.3,
        y: center.y + 0.9 + Math.cos(phi) * 1.3,
        z: center.z + Math.sin(theta) * Math.sin(phi) * 1.3,
      });
    }
  }
}

const shieldTouches = new Map(); // "playerId:targetId" -> tick of the last contact hit

/**
 * The shield dome is a solid wall: enemies that are inside (or try to get in) are set back just
 * outside of it, take damage and are thrown away. The dome is a half sphere around the player's hips.
 */
function keepOutside(player) {
  const center = { x: player.location.x, y: player.location.y + AEGIS_CENTER_HEIGHT, z: player.location.z };
  for (const target of nearbyTargets(player, AEGIS_RADIUS + 3)) {
    const body = { x: target.location.x, y: target.location.y + 0.9, z: target.location.z };
    if (body.y < player.location.y - 1) continue; // below the dome
    if (distance(body, center) >= AEGIS_RADIUS + 0.4) continue;
    let away = { x: body.x - center.x, y: 0, z: body.z - center.z };
    if (Math.hypot(away.x, away.z) < 0.01) away = { x: 1, y: 0, z: 0 };
    away = normalize(away);
    // Out through the side wall, on the same height (a creature on top of the dome stays on top).
    const outside = {
      x: center.x + away.x * (AEGIS_RADIUS + AEGIS_WALL_GAP),
      y: target.location.y,
      z: center.z + away.z * (AEGIS_RADIUS + AEGIS_WALL_GAP),
    };
    try {
      target.teleport(outside, { rotation: target.getRotation(), keepVelocity: false });
    } catch {
      // Chunk not loaded - not important.
    }
    const touchId = `${player.id}:${target.id}`;
    if ((shieldTouches.get(touchId) ?? -99) + AEGIS_TOUCH_EVERY > system.currentTick) continue;
    shieldTouches.set(touchId, system.currentTick);
    try {
      target.applyDamage(AEGIS_TOUCH_DAMAGE, { cause: EntityDamageCause.magic, damagingEntity: player });
      if (target.isValid) pushAway(center, target, AEGIS_TOUCH_PUSH, 0.5);
    } catch {
      // Target just died - not important.
    }
  }
}

// ---------------------------------------------------------------- attacks

const ATTACKS = {
  /** 30-block dash in any direction, like a riptide trident (no particles, no sound). No fall damage afterwards. */
  dash(player) {
    const view = player.getViewDirection();
    protect(player, "fall", 200);
    // Netherite armour resists knockback; scale it away so the dash is always 30 blocks.
    const scale = knockbackScale(player);
    const horizontal = DASH_HORIZONTAL * scale;
    const flat = Math.hypot(view.x, view.z);
    const vertical = (view.y * DASH_VERTICAL + (Math.abs(view.y) < 0.5 ? DASH_LIFT : 0)) * scale;
    player.applyKnockback({ x: view.x * horizontal, z: view.z * horizontal }, vertical);
    // Riptide keeps pushing while the trident spins: keep the speed for the first ticks.
    repeat(4, 1, () => {
      if (!player.isValid || flat < 0.05) return false;
      player.applyKnockback({ x: view.x * horizontal, z: view.z * horizontal }, player.getVelocity().y * scale);
      return true;
    });
    return true;
  },

  /** A ring of netherite swords flies outward; everything it passes takes 3 hearts of damage once. */
  ring(player) {
    const center = { ...player.location };
    const dimension = player.dimension;
    const hit = new Set();
    const swords = [];
    for (let i = 0; i < RING_SWORDS; i++) {
      const angle = (i / RING_SWORDS) * Math.PI * 2;
      const yaw = (angle * 180) / Math.PI - 90; // facing outward (yaw 0 = +z, 90 = -x)
      swords.push({ angle, yaw, entity: spawnFx(dimension, SWORD_FX, { x: center.x, y: center.y + 0.6, z: center.z }, yaw) });
    }
    playSound(player, "mob.warden.sonic_boom");
    repeat(RING_MAX_RADIUS * 2, 1, (tick) => {
      const radius = tick / 2;
      for (const sword of swords) {
        moveFx(sword.entity, {
          x: center.x + Math.cos(sword.angle) * radius,
          y: center.y + 0.6,
          z: center.z + Math.sin(sword.angle) * radius,
        }, sword.yaw);
      }
      if (tick >= RING_MAX_RADIUS * 2) for (const sword of swords) removeFx(sword.entity);
      if (!player.isValid) return true;
      for (const target of nearbyTargets(player, RING_MAX_RADIUS + 2)) {
        if (hit.has(target.id)) continue;
        const flat = horizontalDistance(target.location, center);
        if (flat > radius + 0.5 || Math.abs(target.location.y - center.y) > 3) continue;
        hit.add(target.id);
        target.applyDamage(RING_DAMAGE, { cause: EntityDamageCause.magic, damagingEntity: player });
        pushAway(center, target, 0.6, 0.2);
      }
      return true;
    });
    system.runTimeout(() => swords.forEach((sword) => removeFx(sword.entity)), RING_MAX_RADIUS * 2 + 5);
    return true;
  },

  /** 3 s invulnerable and slow; an explosion around you throws enemies away. */
  fortress(player) {
    player.addEffect("resistance", FORTRESS_TICKS, { amplifier: 4, showParticles: true });
    player.addEffect("slowness", FORTRESS_TICKS, { amplifier: 2, showParticles: true });
    protect(player, "explosion", FORTRESS_TICKS);
    protect(player, "fall", FORTRESS_TICKS);
    const center = { ...player.location };
    player.dimension.createExplosion(center, FORTRESS_POWER, { breaksBlocks: true, causesFire: false });
    breakHardBlocks(player.dimension, center, FORTRESS_HARD_RADIUS);
    for (const target of nearbyTargets(player, 7)) pushAway(center, target, 2.5, 0.6);
    return true;
  },

  /** 8 comets in a ring 10 blocks above you; each explodes and leaves lava. */
  comets(player) {
    const center = player.location;
    protect(player, "explosion", 200);
    protect(player, "fire", 300);
    for (let i = 0; i < COMET_COUNT; i++) {
      const angle = (i / COMET_COUNT) * Math.PI * 2;
      const spawn = {
        x: center.x + Math.cos(angle) * COMET_RING_RADIUS,
        y: center.y + COMET_HEIGHT,
        z: center.z + Math.sin(angle) * COMET_RING_RADIUS,
      };
      launchComet(player, spawn);
    }
    playSound(player, "mob.ghast.fireball");
    return true;
  },

  /**
   * A closed dome of shields for 10 s: you float, regenerate and heal. Enemies are not thrown away
   * and take no damage; they simply cannot get through the wall. At the end the shield bursts.
   */
  aegis(player) {
    const dimension = player.dimension;
    playSound(player, "beacon.activate");
    player.addEffect("regeneration", AEGIS_TICKS, { amplifier: 2, showParticles: true }); // 3x regeneration
    player.addEffect("levitation", 15, { amplifier: 0, showParticles: false });
    player.addEffect("slow_falling", AEGIS_TICKS, { amplifier: 0, showParticles: false });
    protect(player, "fall", AEGIS_TICKS + 60);
    shields.set(player.id, system.currentTick + AEGIS_TICKS);
    const dome = spawnFx(dimension, SHIELD_DOME, player.location);
    keepOutside(player); // whoever stands inside right now is put outside (not thrown)
    repeat(AEGIS_TICKS, 1, (tick) => {
      if (!player.isValid) {
        removeFx(dome);
        return false;
      }
      const center = player.location;
      moveFx(dome, center);
      keepOutside(player);
      if (tick % 20 === 0) {
        player.addEffect("saturation", 20, { amplifier: 0, showParticles: false });
        const hp = player.getComponent("minecraft:health");
        if (hp) hp.setCurrentValue(Math.min(hp.effectiveMax, hp.currentValue + 4)); // instant health I = 2 hearts
        particle(dimension, "minecraft:heart_particle", { ...center, y: center.y + 2 });
      }
      if (tick >= AEGIS_TICKS) {
        // The shield breaks: everyone around is thrown about 20 blocks away.
        removeFx(dome);
        shields.delete(player.id);
        for (const id of shieldTouches.keys()) if (id.startsWith(`${player.id}:`)) shieldTouches.delete(id);
        playSound(player, "random.break");
        particle(dimension, "minecraft:huge_explosion_emitter", { ...center, y: center.y + 1 });
        for (const target of nearbyTargets(player, AEGIS_FINAL_RADIUS)) pushAway(center, target, AEGIS_FINAL_PUSH, 0.7);
      }
      return true;
    });
    return true;
  },

  /**
   * Traps the target (creature or player) in a visible, floating water bubble for 10 s: damage every second,
   * no escape, no hitting, no eating. The owner can hit into the bubble from up to 13 blocks.
   */
  bubble(player) {
    const target = lookedAtOrNearest(player, 20, 10);
    if (!target) {
      player.onScreenDisplay.setActionBar("§7Kein Ziel für die Wasserblase in der Nähe.");
      return false;
    }
    const dimension = target.dimension;
    const start = { ...target.location };
    const startBlocks = bodyBlocks(start);
    let center = start;
    const trap = { ownerId: player.id, until: system.currentTick + BUBBLE_TICKS };
    bubbles.set(target.id, trap);
    const ball = spawnFx(dimension, BUBBLE_FX, center);
    const isPlayer = target.typeId === "minecraft:player";
    playSound(player, "bucket.empty_water", center);
    const end = () => {
      removeFx(ball);
      if (bubbles.get(target.id) === trap) bubbles.delete(target.id);
    };
    repeat(BUBBLE_TICKS, 1, (tick) => {
      if (!target.isValid || bubbles.get(target.id) !== trap) {
        end();
        return false;
      }
      // Players move on their own client: besides the teleport they get effects that hold them in place.
      if (isPlayer && tick % 20 === 1) {
        target.addEffect("slowness", 30, { amplifier: 255, showParticles: false });
        target.addEffect("mining_fatigue", 30, { amplifier: 4, showParticles: false });
        target.addEffect("weakness", 30, { amplifier: 4, showParticles: false });
      }
      try {
        // Float on, unless a wall or ceiling is in the way.
        const next = bubblePosition(start, tick);
        const blocked = [...bodyBlocks(next)].some(([id, spot]) => {
          if (startBlocks.has(id)) return false;
          const block = dimension.getBlock(spot);
          return !block || !(block.isAir || block.isLiquid);
        });
        if (!blocked) center = next;
        target.teleport(center, { keepVelocity: false }); // no rotation: the trapped one may still look around
      } catch {
        // Chunk not loaded - keep trying.
      }
      moveFx(ball, center);
      if (tick % 20 === 0) {
        // Magic: also hurts players with water breathing or a turtle helmet, and creatures that cannot drown.
        target.applyDamage(BUBBLE_DAMAGE, { cause: EntityDamageCause.magic, damagingEntity: player.isValid ? player : undefined });
        playSound(player, "bubble.pop", center);
      }
      if (tick % 8 === 0) bubbleParticles(dimension, center, tick);
      if (tick >= BUBBLE_TICKS) {
        end();
        playSound(player, "bubble.pop", center);
      }
      return true;
    });
    system.runTimeout(end, BUBBLE_TICKS + 5);
    return true;
  },

  automace(player) {
    if (isInAutoMace(player)) return false;
    startAutoMace(player);
    return true;
  },
};

/** Called when a player right-clicks with a relic. */
export function useRelic(player, itemStack) {
  const key = relicKey(itemStack?.typeId);
  if (!key) return;
  const relic = relicConfig(key);
  if (!relic.enabled || relic.attack === "none") return;
  if (serialOf(itemStack) === undefined || serialOf(itemStack) !== registeredSerial(key)) {
    console.log(`[CraftedEffects] ${relic.name}: Seriennummer ${serialOf(itemStack)} passt nicht zu ${registeredSerial(key)}`);
    player.onScreenDisplay.setActionBar("§7Dieser Effekt wird noch geprüft …");
    return;
  }

  if (relic.level < relic.maxLevel) {
    const missing = relic.maxLevel - relic.level;
    player.onScreenDisplay.setActionBar(
      `§7${relic.name}: Spezialangriff ab Level ${relic.maxLevel} – noch ${missing} ${missing === 1 ? "Diadem" : "Diademe"}`,
    );
    return;
  }

  const cooldownId = `${player.id}:${key}`;
  const seconds = attackCooldownLeft(player, key);
  if (seconds > 0) {
    player.onScreenDisplay.setActionBar(`§c${relic.name}: Angriff noch ${seconds} s Abklingzeit`);
    return;
  }

  const attack = ATTACKS[relic.attack];
  if (!attack) return;
  try {
    if (attack(player)) {
      if (relic.cooldown > 0) cooldowns.set(cooldownId, system.currentTick + relic.cooldown * 20);
      player.onScreenDisplay.setActionBar(`§6${relic.name}: §e${relic.attack === "automace" ? "Auto-Mace!" : "Angriff!"}`);
    }
  } catch (error) {
    console.warn(`[CraftedEffects] Angriff ${relic.attack} fehlgeschlagen: ${error}`);
  }
}

/** Seconds until the special attack of this relic is ready again (0 = ready). */
export function attackCooldownLeft(player, key) {
  const readyAt = cooldowns.get(`${player.id}:${key}`) ?? 0;
  return Math.max(0, Math.ceil((readyAt - system.currentTick) / 20));
}

/** Shield hits and bubble rules: runs inside entityHurt / itemUse / swing events. */
export function setupAttacks() {
  // Chat message as soon as a special attack cooldown is over.
  system.runInterval(() => {
    const now = system.currentTick;
    for (const [id, readyAt] of cooldowns) {
      if (readyAt > now) continue;
      cooldowns.delete(id);
      const [playerId, key] = id.split(":");
      const player = world.getEntity(playerId);
      try {
        if (player?.isValid) player.sendMessage(`§6${relicConfig(key).name}: Spezialangriff ist wieder bereit.`);
      } catch {
        // Player left or not ready.
      }
    }
  }, 10);

  world.beforeEvents.entityHurt.subscribe((event) => {
    const attacker = event.damageSource?.damagingEntity;
    const hurt = event.hurtEntity;
    // A trapped enemy cannot hit anyone.
    if (attacker && bubbles.has(attacker.id)) {
      event.cancel = true;
      return;
    }
    // The owner's normal melee on the bubble is replaced by the bubble hits (no double damage).
    if (!bubbleHit && attacker && hurt && bubbles.get(hurt.id)?.ownerId === attacker.id
      && event.damageSource.cause === EntityDamageCause.entityAttack) {
      event.cancel = true;
      return;
    }
    // Nothing gets through the shield: hits and arrows from outside are blocked.
    const shieldEnd = hurt && shields.get(hurt.id);
    if (shieldEnd && system.currentTick <= shieldEnd && attacker && attacker.id !== hurt.id) {
      event.cancel = true;
    }
  });

  // A trapped enemy cannot eat (or drink).
  world.beforeEvents.itemUse.subscribe((event) => {
    if (!bubbles.has(event.source?.id)) return;
    const item = event.itemStack;
    if (item?.getComponent("minecraft:food") || item?.typeId === "minecraft:potion") event.cancel = true;
  });

  // The owner hits into the bubble: every swing that points at the trapped target counts,
  // near or far (up to 13 blocks). Normal melee hits on it are replaced by these hits.
  const lastBubbleHit = new Map();
  world.afterEvents.playerSwingStart.subscribe(({ player }) => {
    if (bubbles.size === 0) return;
    if ((lastBubbleHit.get(player.id) ?? -99) + BUBBLE_HIT_EVERY > system.currentTick) return;
    let hits = [];
    try {
      hits = player.getEntitiesFromViewDirection({ maxDistance: BUBBLE_REACH });
    } catch {
      return;
    }
    const trapped = hits.map((hit) => hit.entity).find((entity) => bubbles.get(entity.id)?.ownerId === player.id);
    if (!trapped) return;
    lastBubbleHit.set(player.id, system.currentTick);
    system.run(() => {
      if (!trapped.isValid || !player.isValid) return;
      bubbleHit = true;
      try {
        trapped.applyDamage(BUBBLE_HIT_DAMAGE, { cause: EntityDamageCause.entityAttack, damagingEntity: player });
      } finally {
        bubbleHit = false;
      }
      playSound(player, "bubble.pop", trapped.location);
    });
  });
}
