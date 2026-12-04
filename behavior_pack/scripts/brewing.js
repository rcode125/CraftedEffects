import { GameMode, system, world } from "@minecraft/server";

// The brewing stand screen does not let you drag an Ominous Bottle into its bottle slots (vanilla
// only accepts potions there). Clicking the stand with an Ominous Bottle in the hand puts one bottle
// into the first free bottle slot; the stand opens as usual and can brew the Stealing bottle.

const BREWING_STAND = "minecraft:brewing_stand";
const OMINOUS_BOTTLE = "minecraft:ominous_bottle";
const BOTTLE_SLOTS = [1, 2, 3]; // 0 = ingredient, 1-3 = bottles, 4 = blaze powder

function putBottle(player, block) {
  if (!player.isValid || block.typeId !== BREWING_STAND) return;
  const stand = block.getComponent("minecraft:inventory")?.container;
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (!stand || !inventory) return;
  const slot = player.selectedSlotIndex;
  const held = inventory.getItem(slot);
  if (held?.typeId !== OMINOUS_BOTTLE) return;
  const free = BOTTLE_SLOTS.find((index) => !stand.getItem(index));
  if (free === undefined) return;

  const bottle = held.clone();
  bottle.amount = 1;
  stand.setItem(free, bottle);
  if (player.getGameMode() !== GameMode.Creative) {
    if (held.amount > 1) {
      held.amount -= 1;
      inventory.setItem(slot, held);
    } else {
      inventory.setItem(slot, undefined);
    }
  }
}

export function setupBrewing() {
  world.beforeEvents.playerInteractWithBlock.subscribe(({ player, block, itemStack, isFirstEvent }) => {
    if (!isFirstEvent || itemStack?.typeId !== OMINOUS_BOTTLE || block.typeId !== BREWING_STAND) return;
    system.run(() => {
      try {
        putBottle(player, block);
      } catch (error) {
        console.warn(`[CraftedEffects] Unheilvolle Flasche nicht in den Braustand gelegt: ${error}`);
      }
    });
  });
}
