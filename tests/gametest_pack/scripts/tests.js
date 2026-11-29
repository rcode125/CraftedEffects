// GameTests for CraftedEffects. They treat the add-on as a black box: they
// only look at what a player could see (item names, lore, effects, inventory, health).
//
// Tests run in parallel and every relic exists only once per world, so each test
// owns one relic and checks several things with it one after another.
import { EquipmentSlot, GameMode, ItemStack, ItemTypes, world } from "@minecraft/server";
import { LookDuration, registerAsync } from "@minecraft/server-gametest";

const TAG = "craftedeffects";
const ARENA = "craftedeffects:arena";
const NAMES = {
  speed: "Effekt Speed",
  strength: "Effekt Strength",
  haste: "Effekt Haste",
  fire: "Effekt Fire",
  health: "Effekt Heal",
  jump: "Effekt Jump",
  water: "Effekt Water",
};
const DIADEM = "craftedeffects:diadem";
// In GameTest coordinates the arena floor (structure layer 0) is at y = 1; creatures stand on y = 2.
const FLOOR = 1;

const relicId = (key) => `craftedeffects:relic_${key}`;

// Log every bit of damage a test player takes, so failures show the cause.
world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage, damageSource }) => {
  if (hurtEntity?.typeId !== "minecraft:player" || !hurtEntity.nameTag?.startsWith("ce_")) return;
  console.warn(`[CE-TEST] ${hurtEntity.nameTag} nimmt ${damage} Schaden durch ${damageSource.cause} (${damageSource.damagingEntity?.typeId ?? "-"})`);
});

function test(name, maxTicks, body) {
  registerAsync("ce", name, body).structureName(ARENA).maxTicks(maxTicks).tag(TAG).padding(24); // explosions must not reach the neighbouring tests
}

/** Runs an add-on admin command, the same way an operator would. */
function command(gameTest, text) {
  gameTest.getDimension().runCommand(text);
}

/** Frees a relic so the test starts from a clean world, whatever earlier runs left behind. */
async function freshRelic(gameTest, key) {
  command(gameTest, `ce:free ${key}`);
  await gameTest.idle(2);
}

function spawnPlayer(gameTest, x, z, name) {
  return gameTest.spawnSimulatedPlayer({ x, y: FLOOR + 1, z }, name, GameMode.Survival);
}

function inventory(player) {
  return player.getComponent("minecraft:inventory").container;
}

function health(entity) {
  return entity.getComponent("minecraft:health").currentValue;
}

function countItems(player, typeId) {
  const container = inventory(player);
  let total = 0;
  for (let slot = 0; slot < container.size; slot++) {
    const item = container.getItem(slot);
    if (item?.typeId === typeId) total += item.amount;
  }
  return total;
}

function flatDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Waits until the condition is true, failing the test after `ticks`. */
async function waitFor(gameTest, ticks, message, condition) {
  for (let tick = 0; tick < ticks; tick++) {
    if (condition()) return;
    await gameTest.idle(1);
  }
  throw new Error(message);
}

/** Gives a "freshly crafted" relic and waits until the add-on has registered it. */
async function craft(gameTest, player, key, slot = 0) {
  player.setItem(new ItemStack(relicId(key), 1), slot, true);
  await waitFor(gameTest, 40, `${NAMES[key]} wurde nicht registriert`, () =>
    inventory(player).getItem(slot)?.nameTag?.includes(NAMES[key]),
  );
}

function loreOf(item) {
  return item?.getLore().join(" ") ?? "";
}

/** Special attacks need the maximum level: raise the relic in `slot` to it like an admin would. */
async function maxLevel(gameTest, player, key, max, slot = 0) {
  command(gameTest, `ce:level ${key} ${max}`);
  await waitFor(gameTest, 40, `${NAMES[key]} hat Level ${max} nicht erreicht`, () =>
    loreOf(inventory(player).getItem(slot)).includes(`${max}/${max}`),
  );
}

// ---------------------------------------------------------------- speed

test("speed_effect_while_carried_and_30_block_dash", 400, async (gameTest) => {
  await freshRelic(gameTest, "speed");
  const player = spawnPlayer(gameTest, 2, 2, "ce_speed");
  await craft(gameTest, player, "speed", 5); // hotbar, not even held
  await waitFor(gameTest, 60, "Schnelligkeit I fehlt", () => player.getEffect("speed")?.amplifier === 0);

  // In the main inventory the effect must stay.
  const relic = inventory(player).getItem(5);
  inventory(player).setItem(5, undefined);
  inventory(player).setItem(20, relic);
  await gameTest.idle(45);
  gameTest.assert(player.getEffect("speed")?.amplifier === 0, "Effekt fehlt, obwohl das Relikt im Inventar liegt");

  // Dash: 30 blocks in the looking direction, no fall damage.
  inventory(player).setItem(20, undefined);
  player.setItem(relic, 0, true);
  await maxLevel(gameTest, player, "speed", 3);
  player.setRotation({ x: 0, y: 0 }); // look straight ahead (south), no steering command
  await gameTest.idle(5);
  const start = { ...player.location };
  player.useItemInSlot(0);
  let farthest = 0;
  for (let tick = 0; tick < 80; tick++) {
    farthest = Math.max(farthest, flatDistance(player.location, start));
    await gameTest.idle(1);
  }
  console.warn(`[CE-TEST] Speed-Dash Weite: ${farthest.toFixed(1)} Blöcke`);
  gameTest.assert(farthest >= 22 && farthest <= 40, `Dash ging ${farthest.toFixed(1)} statt ~30 Blöcke weit`);
  gameTest.assert(health(player) >= 20, `Spieler hat Schaden genommen (${health(player)} HP)`);

  // Without the relic the effect disappears.
  inventory(player).setItem(0, undefined);
  await waitFor(gameTest, 60, "Effekt blieb nach dem Ablegen bestehen", () => !player.getEffect("speed"));
  gameTest.succeed();
});

// ---------------------------------------------------------------- strength + diadem

test("strength_ring_damage_and_diadem_levels", 400, async (gameTest) => {
  await freshRelic(gameTest, "strength");
  const player = spawnPlayer(gameTest, 5, 5, "ce_strength");
  const COOLDOWN = "craftedeffects_strength"; // item cooldown category of the relic
  const pig = gameTest.spawnWithoutBehaviors("minecraft:pig", { x: 10, y: FLOOR + 1, z: 5 });
  const pigBefore = health(pig);
  await craft(gameTest, player, "strength");

  // Below the maximum level the special attack is locked.
  player.useItemInSlot(0);
  await gameTest.idle(30);
  gameTest.assert(health(pig) === pigBefore, "Spezialangriff lief schon auf Level 1");
  gameTest.assert(player.getItemCooldown(COOLDOWN) === 0, "Abklingzeit läuft, obwohl kein Angriff ausgelöst wurde");

  // Diadem: relic in the offhand, diadem in the hand.
  const equippable = player.getComponent("minecraft:equippable");
  const relic = inventory(player).getItem(0);
  inventory(player).setItem(0, undefined);
  equippable.setEquipment(EquipmentSlot.Offhand, relic);
  player.setItem(new ItemStack(DIADEM, 3), 1, true);
  await gameTest.idle(20);

  player.useItemInSlot(1);
  await waitFor(gameTest, 40, "Diadem hat das Level nicht erhöht", () =>
    loreOf(equippable.getEquipment(EquipmentSlot.Offhand)).includes("2/3"),
  );
  gameTest.assert(countItems(player, DIADEM) === 2, "Diadem wurde nicht verbraucht");
  await waitFor(gameTest, 60, "Stärke II fehlt nach dem Level-Up", () => player.getEffect("strength")?.amplifier === 1);

  player.useItemInSlot(1);
  await waitFor(gameTest, 40, "Level 3 nicht erreicht", () =>
    loreOf(equippable.getEquipment(EquipmentSlot.Offhand)).includes("3/3"),
  );
  player.useItemInSlot(1); // already at the maximum: nothing may be used up
  await gameTest.idle(10);
  gameTest.assert(countItems(player, DIADEM) === 1, "Diadem wurde am Maximallevel verbraucht");

  // At the maximum level the ring works.
  const maxed = equippable.getEquipment(EquipmentSlot.Offhand);
  equippable.setEquipment(EquipmentSlot.Offhand, undefined);
  player.setItem(maxed, 0, true);
  await gameTest.idle(15);
  player.useItemInSlot(0);
  await waitFor(gameTest, 40, "Kraftring hat das Schwein nicht getroffen", () => !pig.isValid || health(pig) < pigBefore);
  gameTest.assert(!pig.isValid || pigBefore - health(pig) >= 5.9, `Kraftring machte ${pigBefore - health(pig)} statt 6 Schaden`);

  // The cooldown is visible on the item (like on a wind charge): 60 s are running.
  const sweep = player.getItemCooldown(COOLDOWN);
  console.warn(`[CE-TEST] Abklingzeit auf dem Item: ${sweep} Ticks`);
  gameTest.assert(sweep > 1100 && sweep <= 1200, `Abklingzeit auf dem Item ist ${sweep} statt ~1200 Ticks`);
  gameTest.succeed();
});

// ---------------------------------------------------------------- haste

test("haste_duplicate_refund_and_fortress", 400, async (gameTest) => {
  await freshRelic(gameTest, "haste");
  const owner = spawnPlayer(gameTest, 3, 3, "ce_haste");
  const copier = spawnPlayer(gameTest, 9, 9, "ce_copier");
  await craft(gameTest, owner, "haste");

  copier.setItem(new ItemStack(relicId("haste"), 1), 0, true);
  await waitFor(gameTest, 40, "Zweites Exemplar wurde nicht entfernt", () => countItems(copier, relicId("haste")) === 0);
  gameTest.assert(countItems(copier, "minecraft:diamond_pickaxe") === 2, "2 Diamant-Spitzhacken nicht zurückgegeben");
  gameTest.assert(countItems(copier, "minecraft:tnt") === 2, "2 TNT nicht zurückgegeben");
  gameTest.assert(countItems(copier, "minecraft:glass_bottle") === 1, "Glasflasche nicht zurückgegeben");
  copier.disconnect();

  const cow = gameTest.spawnWithoutBehaviors("minecraft:cow", { x: 5, y: FLOOR + 1, z: 3 }); // the test world is peaceful
  const cowBefore = health(cow);
  await maxLevel(gameTest, owner, "haste", 5);
  owner.useItemInSlot(0);
  await waitFor(gameTest, 40, "Bollwerk-Explosion hat die Kuh nicht getroffen", () => !cow.isValid || health(cow) < cowBefore);
  gameTest.assert(owner.getEffect("resistance")?.amplifier === 4, "Resistenz V fehlt");
  await gameTest.idle(20);
  gameTest.assert(health(owner) >= 20, `Spieler hat Schaden genommen (${health(owner)} HP)`);
  gameTest.succeed();
});

// ---------------------------------------------------------------- fire

test("fire_lore_comets_lava_and_admin_command", 500, async (gameTest) => {
  await freshRelic(gameTest, "fire");
  const player = spawnPlayer(gameTest, 6, 6, "ce_fire");
  await craft(gameTest, player, "fire");
  const lore = loreOf(inventory(player).getItem(0));
  gameTest.assert(lore.includes("Feuerresistenz I") && lore.includes("1/1"), `Beschreibung stimmt nicht: ${lore}`);

  player.useItemInSlot(0);
  let lava = false;
  for (let tick = 0; tick < 100 && !lava; tick++) {
    await gameTest.idle(1);
    for (let x = 0; x < 12 && !lava; x++) {
      for (let z = 0; z < 12 && !lava; z++) {
        for (let y = FLOOR; y < FLOOR + 4 && !lava; y++) {
          const type = gameTest.getBlock({ x, y, z })?.typeId;
          lava = type === "minecraft:lava" || type === "minecraft:flowing_lava";
        }
      }
    }
  }
  gameTest.assert(lava, "Kometen haben keine Lava hinterlassen");
  await gameTest.idle(40);
  // The lava must flow (still lava would stay one block per comet).
  let lavaBlocks = 0;
  let flowing = 0;
  for (let x = -2; x < 15; x++) {
    for (let z = -2; z < 15; z++) {
      for (let y = FLOOR - 3; y < FLOOR + 5; y++) {
        const block = gameTest.getBlock({ x, y, z });
        if (block?.typeId !== "minecraft:lava" && block?.typeId !== "minecraft:flowing_lava") continue;
        lavaBlocks++;
        if (block.permutation.getState("liquid_depth") > 0) flowing++;
      }
    }
  }
  console.warn(`[CE-TEST] Kometen-Lava: ${lavaBlocks} Blöcke, davon ${flowing} fließend`);
  gameTest.assert(flowing > 0, `Kometen-Lava fließt nicht (${lavaBlocks} Lavablöcke, keiner fließend)`);
  gameTest.assert(health(player) >= 20, `Spieler hat durch eigene Kometen Schaden genommen (${health(player)} HP)`);

  // Admin command changes the permanent effect.
  command(gameTest, "ce:effect fire speed 1");
  await waitFor(gameTest, 60, "Geänderter Effekt (Schnelligkeit) fehlt", () => player.getEffect("speed") !== undefined);
  command(gameTest, "ce:effect fire fire_resistance 1"); // restore the default
  gameTest.succeed();
});

// ---------------------------------------------------------------- health

test("health_shield_and_level_reset_after_loss", 900, async (gameTest) => {
  await freshRelic(gameTest, "health");
  const player = spawnPlayer(gameTest, 5, 5, "ce_health");
  const pig = gameTest.spawnWithoutBehaviors("minecraft:pig", { x: 7, y: FLOOR + 1, z: 5 });
  await craft(gameTest, player, "health");
  await maxLevel(gameTest, player, "health", 5);
  await gameTest.idle(30);
  player.getComponent("minecraft:health").setCurrentValue(10); // direct, no damage immunity involved
  const hurt = health(player);
  const pigBefore = health(pig);
  player.useItemInSlot(0);
  await gameTest.idle(5);
  // The pig stood inside the dome: it is set just outside the wall, not thrown away, and not hurt.
  const pigAfter = flatDistance(pig.location, player.location);
  console.warn(`[CE-TEST] Schwein nach Schildstart: ${pigAfter.toFixed(1)} Blöcke entfernt`);
  gameTest.assert(pigAfter >= 3.5 && pigAfter < 6, `Schwein steht ${pigAfter.toFixed(1)} Blöcke entfernt statt direkt vor der Wand`);
  // It cannot get back in.
  for (let tick = 0; tick < 30; tick++) {
    try {
      pig.teleport({ x: player.location.x + 1.5, y: pig.location.y, z: player.location.z }); // tries to get in
    } catch {
      // ignore
    }
    await gameTest.idle(1);
  }
  const pigInside = flatDistance(pig.location, player.location);
  gameTest.assert(pigInside >= 3.5, `Schwein ist durch das Schild gekommen (${pigInside.toFixed(1)} Blöcke)`);
  gameTest.assert(health(pig) === pigBefore, `Schwein hat am Schild Schaden genommen (${pigBefore} -> ${health(pig)})`);
  gameTest.assert(health(player) > hurt, `Lebensschild hat nicht geheilt (${hurt} -> ${health(player)} HP)`);
  // Still there after 8 s (it lasts 10 s).
  await gameTest.idle(125);
  const domes = gameTest.getDimension().getEntities({ type: "craftedeffects:shield_dome", location: player.location, maxDistance: 3 });
  gameTest.assert(domes.length === 1, "Schildkuppel ist nach 8 s schon weg");
  await gameTest.idle(60);

  // Raise the level, lose the relic in lava, craft it again: back to level 1.
  command(gameTest, "ce:level health 3");
  await waitFor(gameTest, 40, "Level 3 wurde nicht gesetzt", () => loreOf(inventory(player).getItem(0)).includes("3/5"));
  const lore = loreOf(inventory(player).getItem(0));
  gameTest.assert(lore.includes("26 Herzen"), `Level 3 sollte 26 Herzen geben: ${lore}`);
  const relic = inventory(player).getItem(0);
  inventory(player).setItem(0, undefined);
  gameTest.setBlockType("minecraft:lava", { x: 10, y: FLOOR, z: 10 }); // a lava pit in the floor
  gameTest.spawnItem(relic, { x: 10.5, y: FLOOR + 1.5, z: 10.5 });
  await gameTest.idle(120); // burn + the add-on's 3 s loss check

  await craft(gameTest, player, "health", 1);
  gameTest.assert(loreOf(inventory(player).getItem(1)).includes("1/5"), "Neu gecraftetes Relikt ist nicht auf Level 1");
  gameTest.succeed();
});

// ---------------------------------------------------------------- jump

test("jump_automace_30_blocks_and_smash", 500, async (gameTest) => {
  await freshRelic(gameTest, "jump");
  const player = spawnPlayer(gameTest, 2, 2, "ce_mace"); // no mace: the Auto-Mace must work without one
  const target = gameTest.spawnWithoutBehaviors("minecraft:iron_golem", { x: 9, y: FLOOR + 1, z: 9 });
  const before = health(target);
  await craft(gameTest, player, "jump");
  await maxLevel(gameTest, player, "jump", 4);

  player.setRotation({ x: 20, y: 0 });
  await gameTest.idle(2);
  const pitchBefore = player.getRotation().x;
  const startY = player.location.y;
  let apex = startY;
  let pitchMoved = 0;
  player.useItemInSlot(0);
  for (let tick = 0; tick < 70; tick++) {
    apex = Math.max(apex, player.location.y);
    pitchMoved = Math.max(pitchMoved, Math.abs(player.getRotation().x - pitchBefore));
    await gameTest.idle(1);
  }
  gameTest.assert(pitchMoved < 1, `Die Kamera wurde beim Start um ${pitchMoved.toFixed(1)}° gedreht`);
  console.warn(`[CE-TEST] Auto-Mace Flughöhe: ${(apex - startY).toFixed(1)} Blöcke`);
  gameTest.assert(apex - startY >= 25 && apex - startY <= 36, `Auto-Mace flog ${(apex - startY).toFixed(1)} statt ~30 Blöcke hoch`);

  player.lookAtEntity(target, LookDuration.Continuous);
  for (let tick = 0; tick < 200 && health(target) >= before; tick++) await gameTest.idle(1);
  gameTest.assert(health(target) < before, "Auto-Mace hat das Ziel nicht getroffen");
  const dealt = before - health(target);
  console.warn(`[CE-TEST] Auto-Mace Schaden ohne Mace: ${dealt.toFixed(1)}`);
  gameTest.assert(dealt >= 20, `Auto-Mace ohne Mace machte nur ${dealt.toFixed(1)} Schaden (Smash erwartet)`);
  await gameTest.idle(40);
  gameTest.assert(health(player) >= 20, "Spieler hat Fallschaden genommen");
  gameTest.succeed();
});

// ---------------------------------------------------------------- water

test("water_depth_strider_carried_and_bubble_on_player", 600, async (gameTest) => {
  await freshRelic(gameTest, "water");
  const owner = spawnPlayer(gameTest, 3, 3, "ce_water");
  const victim = spawnPlayer(gameTest, 3, 7, "ce_victim");
  const equippable = owner.getComponent("minecraft:equippable");
  equippable.setEquipment(EquipmentSlot.Feet, new ItemStack("minecraft:diamond_boots", 1));
  await craft(gameTest, owner, "water", 20); // main inventory, not in the hand
  const depthStrider = () =>
    equippable.getEquipment(EquipmentSlot.Feet)?.getComponent("minecraft:enchantable")?.getEnchantment("depth_strider")?.level ?? 0;
  await waitFor(gameTest, 60, "Tiefenläufer fehlt, obwohl der Effekt im Inventar liegt", () => depthStrider() === 3);

  const relic = inventory(owner).getItem(20);
  inventory(owner).setItem(20, undefined);
  owner.setItem(relic, 0, true);
  await maxLevel(gameTest, owner, "water", 3);
  owner.lookAtEntity(victim, LookDuration.Continuous);
  await gameTest.idle(5);
  const start = { ...victim.location };
  const before = health(victim);
  owner.useItemInSlot(0);
  await gameTest.idle(5);
  const balls = gameTest.getDimension().getEntities({ type: "craftedeffects:bubble", location: victim.location, maxDistance: 2 });
  gameTest.assert(balls.length === 1, "Keine sichtbare Wasserblase um den Spieler");
  for (let tick = 0; tick < 40; tick++) {
    victim.moveRelative(0, 1); // tries to walk away
    await gameTest.idle(1);
  }
  victim.stopMoving();
  const moved = flatDistance(victim.location, start);
  gameTest.assert(moved < 1, `Gefangener Spieler ist ${moved.toFixed(1)} Blöcke entkommen`);
  gameTest.assert(health(victim) < before, "Wasserblase macht dem Spieler keinen Schaden");

  // The owner hits into the bubble.
  await gameTest.idle(12); // out of the damage immunity of the last bubble tick
  const beforeHit = health(victim);
  owner.attackEntity(victim);
  await gameTest.idle(3);
  console.warn(`[CE-TEST] Schlag in die Blase: ${beforeHit} -> ${health(victim)}`);
  gameTest.assert(health(victim) <= beforeHit - 4, `Schlag in die Blase kam nicht an (${beforeHit} -> ${health(victim)})`);

  // Without the relic the enchantment goes away again.
  inventory(owner).setItem(0, undefined);
  await waitFor(gameTest, 60, "Tiefenläufer blieb nach dem Ablegen", () => depthStrider() === 0);
  gameTest.succeed();
});

// ---------------------------------------------------------------- stealing

test("stealing_is_brewed_from_an_ominous_bottle", 600, async (gameTest) => {
  const spot = { x: 11, y: FLOOR + 1, z: 11 };
  gameTest.setBlockType("minecraft:brewing_stand", spot);
  await gameTest.idle(2);
  const container = gameTest.getBlock(spot).getComponent("minecraft:inventory").container;
  container.setItem(0, new ItemStack("minecraft:amethyst_shard", 1));
  container.setItem(1, new ItemStack("minecraft:ominous_bottle", 1));
  container.setItem(4, new ItemStack("minecraft:blaze_powder", 1));
  await waitFor(gameTest, 500, `Braustand hat keine Stealing-Flasche gebraut (Slot 1: ${container.getItem(1)?.typeId})`, () =>
    container.getItem(1)?.typeId === "craftedeffects:stealing_1",
  );
  gameTest.succeed();
});

// ---------------------------------------------------------------- shipped pack

// Smoke test for the shipped pack (stable API, no simulated players needed).
registerAsync("ce", "smoke_shipped_addon_loads", async (gameTest) => {
  for (const key of Object.keys(NAMES)) {
    gameTest.assert(ItemTypes.get(relicId(key)) !== undefined, `Item ${relicId(key)} fehlt`);
  }
  gameTest.assert(ItemTypes.get(DIADEM) !== undefined, "Diadem fehlt");
  const result = gameTest.getDimension().runCommand("ce:list");
  gameTest.assert(result.successCount > 0, "/ce:list hat nicht funktioniert");
  gameTest.succeed();
})
  .structureName(ARENA)
  .maxTicks(100)
  .tag("smoke");
