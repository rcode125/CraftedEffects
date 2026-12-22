import { EnchantmentTypes, ItemStack, system, world } from "@minecraft/server";
import { DATA } from "./data.js";
import { giveOrDrop, hopperNearby } from "./registry.js";

// The Netherite Mace exists only once per world. The recipe gives a placeholder item; as soon as it
// is in an inventory it becomes a real vanilla mace (so the smash attack, Density and Wind Burst work
// as usual) with a serial number, Density V and Wind Burst III. All other maces lose every enchantment.
// If the mace is destroyed (void, lava, despawned, worn out) it can be crafted again.

const CRAFTED_ID = DATA.netheriteMace.item;
const MACE = "minecraft:mace";
const STATE_KEY = "ce:netherite_mace";
const SERIAL_PROPERTY = "ce:mace_serial";
const ENCHANTMENTS = [["density", 5], ["wind_burst", 3]];
const SCAN_TICKS = 10;
const WORN_OUT_MARGIN = 3; // uses left at which a mace that vanishes right after a hit counts as broken

let state; // { next, serial, holder }
let lastSeen; // { playerId, slot, usesLeft } of the valid mace at the last look
const pickedUp = new Set(); // item entity ids of the mace that somebody just picked up

function load() {
  if (state) return state;
  state = { next: 1 };
  try {
    const raw = world.getDynamicProperty(STATE_KEY);
    if (typeof raw === "string") state = { ...state, ...JSON.parse(raw) };
  } catch (error) {
    console.warn(`[CraftedEffects] Netherite-Mace-Register beschädigt, wird neu angelegt: ${error}`);
  }
  return state;
}

function save() {
  world.setDynamicProperty(STATE_KEY, JSON.stringify(load()));
}

function serialOf(item) {
  return item?.typeId === MACE ? item.getDynamicProperty(SERIAL_PROPERTY) : undefined;
}

function isValidMace(item) {
  const serial = serialOf(item);
  return serial !== undefined && serial === load().serial;
}

export function maceStatus() {
  const { serial, holder } = load();
  return serial === undefined ? "frei" : `existiert, zuletzt bei ${holder ?? "?"}`;
}

/** The mace may be crafted again; an old copy becomes invalid. Returns false if it was free already. */
export function freeMace(why = "") {
  const data = load();
  if (data.serial === undefined) return false;
  data.serial = undefined;
  data.holder = undefined;
  lastSeen = undefined;
  save();
  world.sendMessage(`§eDie Netherite Mace ${why}kann wieder gecraftet werden.`);
  return true;
}

/** Makes sure the mace has exactly its fixed levels. Returns true if something was changed. */
function fixEnchantments(item) {
  const enchantable = item.getComponent("minecraft:enchantable");
  let changed = false;
  for (const [id, level] of ENCHANTMENTS) {
    const current = enchantable.getEnchantment(id)?.level;
    if (current === level) continue;
    if (current !== undefined) enchantable.removeEnchantment(id);
    enchantable.addEnchantment({ type: EnchantmentTypes.get(id), level });
    changed = true;
  }
  return changed;
}

function createMace(player) {
  const data = load();
  const item = new ItemStack(MACE, 1);
  item.nameTag = "§r§5Netherite Mace";
  item.setLore(["§r§7Gibt es nur 1-mal pro Welt"]);
  fixEnchantments(item);
  const serial = data.next;
  item.setDynamicProperty(SERIAL_PROPERTY, serial);
  Object.assign(data, { next: serial + 1, serial, holder: player.name });
  save();
  return item;
}

function onCrafted(player, container, slot) {
  if (load().serial !== undefined) {
    container.setItem(slot, undefined);
    for (const typeId of DATA.netheriteMace.refund) giveOrDrop(player, new ItemStack(typeId, 1));
    player.onScreenDisplay.setActionBar("§cDie Netherite Mace existiert bereits in dieser Welt. Die Zutaten wurden zurückgegeben.");
    return;
  }
  container.setItem(slot, createMace(player));
  world.sendMessage(`§6${player.name} hat die §5Netherite Mace§6 erschaffen!`);
}

function remember(player, slot, item) {
  const durability = item.getComponent("minecraft:durability");
  lastSeen = { playerId: player.id, slot, usesLeft: durability ? durability.maxDurability - durability.damage : Infinity };
}

/** Checks all maces of a player. Returns true if the valid Netherite Mace is among them. */
function scanPlayer(player, alreadyFound) {
  const container = player.getComponent("minecraft:inventory")?.container;
  let found = false;
  for (let slot = 0; slot < (container?.size ?? 0); slot++) {
    let item = container.getItem(slot);
    if (item?.typeId === CRAFTED_ID) {
      onCrafted(player, container, slot);
      item = container.getItem(slot);
    }
    if (item?.typeId !== MACE) continue;
    if (serialOf(item) === undefined) {
      const enchantable = item.getComponent("minecraft:enchantable");
      if (!enchantable?.getEnchantments().length) continue;
      enchantable.removeAllEnchantments();
      container.setItem(slot, item);
      player.onScreenDisplay.setActionBar("§6Nur die Netherite Mace kann verzaubert sein.");
      continue;
    }
    if (!isValidMace(item) || alreadyFound || found) {
      container.setItem(slot, undefined);
      player.sendMessage("§cDiese Netherite Mace war eine ungültige Kopie und wurde entfernt.");
      continue;
    }
    found = true;
    if (fixEnchantments(item)) container.setItem(slot, item);
    remember(player, slot, item);
    if (load().holder !== player.name) {
      load().holder = player.name;
      save();
    }
  }
  return found;
}

/** Right after a hit or a mined block: did the mace just wear out in the player's hand? */
function checkWornOut(player) {
  if (!player?.isValid || lastSeen?.playerId !== player.id || lastSeen.slot !== player.selectedSlotIndex) return;
  const item = player.getComponent("minecraft:inventory")?.container?.getItem(lastSeen.slot);
  if (isValidMace(item)) remember(player, lastSeen.slot, item);
  else if (!item && lastSeen.usesLeft <= WORN_OUT_MARGIN) freeMace("ist zerbrochen und ");
}

export function setupNetheriteMace() {
  system.runInterval(() => {
    let found = false;
    for (const player of world.getAllPlayers()) {
      if (!player) continue;
      try {
        found = scanPlayer(player, found) || found;
      } catch (error) {
        console.warn(`[CraftedEffects] Maces von ${player.name} nicht prüfbar: ${error}`);
      }
    }
  }, SCAN_TICKS);

  world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => {
    if (damagingEntity?.typeId === "minecraft:player") system.run(() => checkWornOut(damagingEntity));
  });
  world.afterEvents.playerBreakBlock.subscribe(({ player }) => system.run(() => checkWornOut(player)));

  world.beforeEvents.entityItemPickup.subscribe(({ item }) => {
    if (isValidMace(item?.getComponent("minecraft:item")?.itemStack)) pickedUp.add(item.id);
  });

  // The mace on the ground is gone: burnt, blown up, fallen into the void or despawned.
  world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => {
    if (removedEntity?.typeId !== "minecraft:item") return;
    const item = removedEntity.getComponent("minecraft:item")?.itemStack;
    if (!isValidMace(item)) return;
    const { id, dimension } = removedEntity;
    const serial = serialOf(item);
    const location = { ...removedEntity.location };
    system.runTimeout(() => {
      if (pickedUp.delete(id) || load().serial !== serial) return;
      if (location.y >= dimension.heightRange.min) {
        if (!dimension.getBlock(location)) return; // chunk unloaded: the item still exists there
        if (hopperNearby(dimension, location)) return; // went into a container
      }
      freeMace("wurde zerstört und ");
    }, 2);
  });
}
