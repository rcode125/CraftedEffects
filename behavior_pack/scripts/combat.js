import { EquipmentSlot, system, world } from "@minecraft/server";

// Combat mode: a player who hits another player (and the one hit) is in combat for 1 min; every
// further hit starts the minute again. In combat: no elytra (it is moved into the inventory),
// no end crystals and no respawn anchors (neither used nor placed). Logging out in combat
// kills the player as soon as they join again.

const COMBAT_TICKS = 60 * 20;
const CHECK_TICKS = 5;
const PROPERTY = "ce:in_combat"; // stays set while offline: logging out in combat = death on rejoin
const ELYTRA = "minecraft:elytra";
const END_CRYSTAL = "minecraft:end_crystal";
const RESPAWN_ANCHOR = "minecraft:respawn_anchor";

const combatUntil = new Map(); // player id -> tick at which the combat mode ends

export function inCombat(player) {
  return (combatUntil.get(player?.id) ?? 0) > system.currentTick;
}

function startCombat(player) {
  const fresh = !inCombat(player);
  combatUntil.set(player.id, system.currentTick + COMBAT_TICKS);
  if (!fresh) return;
  player.setDynamicProperty(PROPERTY, true);
  player.onScreenDisplay.setActionBar("§cKampfmodus (1 min): keine Elytra, Endkristalle und Seelenanker. Ausloggen = Tod!");
}

function endCombat(player, message) {
  combatUntil.delete(player.id);
  player.setDynamicProperty(PROPERTY, undefined);
  if (message) player.onScreenDisplay.setActionBar("§aDu bist nicht mehr im Kampfmodus.");
}

function giveOrDrop(player, item) {
  const leftover = player.getComponent("minecraft:inventory")?.container?.addItem(item);
  if (leftover) player.dimension.spawnItem(leftover, player.location);
}

/** Takes the elytra off a player in combat. */
function removeElytra(player) {
  const equipment = player.getComponent("minecraft:equippable");
  const chest = equipment?.getEquipment(EquipmentSlot.Chest);
  if (chest?.typeId !== ELYTRA) return;
  equipment.setEquipment(EquipmentSlot.Chest, undefined);
  giveOrDrop(player, chest);
  player.onScreenDisplay.setActionBar("§cIm Kampfmodus keine Elytra!");
}

function warn(player, text) {
  system.run(() => {
    if (player.isValid) player.onScreenDisplay.setActionBar(`§cIm Kampfmodus ${text}!`);
  });
}

export function setupCombat() {
  // A player hurts another player (melee, projectiles, relic attacks).
  world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
    const attacker = damageSource?.damagingEntity;
    if (hurtEntity?.typeId !== "minecraft:player" || attacker?.typeId !== "minecraft:player") return;
    if (attacker.id === hurtEntity.id) return;
    for (const player of [attacker, hurtEntity]) {
      try {
        if (player.isValid) startCombat(player);
      } catch {
        // Not important.
      }
    }
  });

  // Respawn anchors and end crystals: neither placed nor used (charging or setting off an anchor).
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    if (!inCombat(event.player)) return;
    const item = event.itemStack?.typeId;
    if (item === END_CRYSTAL) {
      event.cancel = true;
      warn(event.player, "keine Endkristalle");
    } else if (item === RESPAWN_ANCHOR || event.block.typeId === RESPAWN_ANCHOR) {
      event.cancel = true;
      warn(event.player, "keine Seelenanker");
    }
  });

  // Hitting (or shooting) an end crystal would set it off.
  world.beforeEvents.entityHurt.subscribe((event) => {
    if (event.hurtEntity?.typeId !== END_CRYSTAL) return;
    const attacker = event.damageSource?.damagingEntity;
    if (attacker?.typeId !== "minecraft:player" || !inCombat(attacker)) return;
    event.cancel = true;
    warn(attacker, "keine Endkristalle");
  });

  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      if (!player || !combatUntil.has(player.id)) continue;
      try {
        if (inCombat(player)) removeElytra(player);
        else endCombat(player, true);
      } catch {
        // Player not ready; the next run catches up.
      }
    }
  }, CHECK_TICKS);

  // Dying ends the combat mode.
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId !== "minecraft:player") return;
    try {
      endCombat(deadEntity, false);
    } catch {
      // Not important.
    }
  });

  world.afterEvents.playerLeave.subscribe(({ playerId }) => combatUntil.delete(playerId));

  // Logged out in combat: the player dies as soon as they are back.
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!initialSpawn || player.getDynamicProperty(PROPERTY) !== true) return;
    player.setDynamicProperty(PROPERTY, undefined);
    system.runTimeout(() => {
      if (!player.isValid) return;
      try {
        player.kill();
        player.sendMessage("§cDu hast dich im Kampfmodus ausgeloggt und bist deshalb gestorben.");
      } catch (error) {
        console.warn(`[CraftedEffects] Kampf-Logout von ${player.name} nicht bestraft: ${error}`);
      }
    }, 20);
  });
}
