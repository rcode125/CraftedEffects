import { EquipmentSlot, system, world } from "@minecraft/server";

// Some enchantments are only allowed on one item: on every other item in a player's inventory
// (hotbar, off-hand) the enchantment is removed. Enchanted books keep it, so it can still be put
// onto the allowed item at the anvil. (Maces have their own rule: netheritemace.js.)

const BOOK = "minecraft:enchanted_book";
const RULES = [
  { enchantment: "fire_aspect", item: "minecraft:netherite_sword", hint: "§6Feueraspekt geht nur auf Netherite-Schwertern." },
  { enchantment: "lunge", item: "minecraft:netherite_spear", hint: "§6Lunge geht nur auf Netherite-Speeren." },
];
const CHECK_TICKS = 20;

/** Removes forbidden enchantments from the item. Returns the hint to show, or undefined if nothing had to change. */
function strip(item) {
  if (!item || item.typeId === BOOK) return undefined;
  const enchantable = item.getComponent("minecraft:enchantable");
  if (!enchantable) return undefined;
  let hint;
  for (const rule of RULES) {
    if (item.typeId === rule.item || !enchantable.hasEnchantment(rule.enchantment)) continue;
    enchantable.removeEnchantment(rule.enchantment);
    hint = rule.hint;
  }
  return hint;
}

function checkPlayer(player) {
  let hint;
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (inventory) {
    for (let slot = 0; slot < inventory.size; slot++) {
      const item = inventory.getItem(slot);
      const removed = strip(item);
      if (removed) {
        inventory.setItem(slot, item);
        hint = removed;
      }
    }
  }
  const equipment = player.getComponent("minecraft:equippable");
  const offhand = equipment?.getEquipment(EquipmentSlot.Offhand);
  const removed = strip(offhand);
  if (removed) {
    equipment.setEquipment(EquipmentSlot.Offhand, offhand);
    hint = removed;
  }
  if (hint) player.onScreenDisplay.setActionBar(hint);
}

export function setupEnchantRules() {
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      if (!player) continue;
      try {
        checkPlayer(player);
      } catch {
        // Player not ready; the next run catches up.
      }
    }
  }, CHECK_TICKS);
}
