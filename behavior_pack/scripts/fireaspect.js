import { EquipmentSlot, system, world } from "@minecraft/server";

// Fire Aspect is only allowed on netherite swords: on every other item in a player's inventory
// (hotbar, off-hand) the enchantment is removed. Enchanted books keep it, so it can still be put
// onto a netherite sword at the anvil.

const FIRE_ASPECT = "fire_aspect";
const ALLOWED = new Set(["minecraft:netherite_sword", "minecraft:enchanted_book"]);
const CHECK_TICKS = 20;

/** Returns the item without Fire Aspect, or undefined if nothing had to change. */
function stripped(item) {
  if (!item || ALLOWED.has(item.typeId)) return undefined;
  const enchantable = item.getComponent("minecraft:enchantable");
  if (!enchantable?.hasEnchantment(FIRE_ASPECT)) return undefined;
  enchantable.removeEnchantment(FIRE_ASPECT);
  return item;
}

function checkPlayer(player) {
  let removed = false;
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (inventory) {
    for (let slot = 0; slot < inventory.size; slot++) {
      const item = stripped(inventory.getItem(slot));
      if (item) {
        inventory.setItem(slot, item);
        removed = true;
      }
    }
  }
  const equipment = player.getComponent("minecraft:equippable");
  const offhand = stripped(equipment?.getEquipment(EquipmentSlot.Offhand));
  if (offhand) {
    equipment.setEquipment(EquipmentSlot.Offhand, offhand);
    removed = true;
  }
  if (removed) player.onScreenDisplay.setActionBar("§6Feueraspekt geht nur auf Netherite-Schwertern.");
}

export function setupFireAspect() {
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
