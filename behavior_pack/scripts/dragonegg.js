import { EquipmentSlot } from "@minecraft/server";

// Carrying the dragon egg (inventory, hotbar or off-hand) gives the permanent effect of all 7 relics
// at level 1 (effects.js; no special attack, no boost-up) and Stealing the whole time (stealing.js).

const DRAGON_EGG = "minecraft:dragon_egg";

export function hasDragonEgg(player) {
  try {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
      for (let slot = 0; slot < inventory.size; slot++) {
        if (inventory.getItem(slot)?.typeId === DRAGON_EGG) return true;
      }
    }
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Offhand)?.typeId === DRAGON_EGG;
  } catch {
    return false; // player not ready
  }
}
