#!/usr/bin/env python3
"""Generate every relic file of the add-on from one table.

Writes item and recipe JSON, the effect entities (sword ring, shield dome),
the touch crosshair UI, item textures (a PNG in art/items/ replaces the
generated one), language files, the script data
module (behavior_pack/scripts/data.js) and the player guide EFFEKTE.md.
Edit the tables below, then run this script (build_addon.py runs it too).
"""

import json
import struct
import zlib
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BP_DIR = ROOT / "behavior_pack"
RP_DIR = ROOT / "resource_pack"
ART_DIR = ROOT / "art" / "items"  # hand-drawn textures (e.g. from the Pixelstation) win over generated ones

NAMESPACE = "craftedeffects"
ITEM_FORMAT = "1.21.90"
RECIPE_FORMAT = "1.20.10"
CONFIG_VERSION = 11  # bump when the relic table changes; old world settings are migrated (levels kept). 6 = cooldown-bar version

# Item ids used in recipes -> German name (for EFFEKTE.md)
ITEM_NAMES = {
    "minecraft:firework_rocket": "Feuerwerksrakete",
    "minecraft:flow_armor_trim_smithing_template": "Flow-Rüstungsbesatz",
    "minecraft:bolt_armor_trim_smithing_template": "Bolt-Rüstungsbesatz",
    "minecraft:nautilus_shell": "Nautilusschale",
    "minecraft:glass_bottle": "Glasflasche",
    "minecraft:diamond_leggings": "Diamanthose",
    "minecraft:diamond_pickaxe": "Diamant-Spitzhacke",
    "minecraft:diamond": "Diamant",
    "minecraft:emerald": "Smaragd",
    "minecraft:blaze_rod": "Lohenrute",
    "minecraft:gold_ingot": "Goldbarren",
    "minecraft:netherite_scrap": "Netheritplatten (aus Antikem Schutt)",
    "craftedeffects:netherite_core": "Netherite Core",
    "minecraft:magma_cream": "Magmacreme",
    "minecraft:golden_apple": "Goldener Apfel",
    "minecraft:breeze_rod": "Breeze-Rute",
    "minecraft:player_head": "Spielerkopf",
    "minecraft:ender_eye": "Enderauge",
    "minecraft:diamond_axe": "Diamantaxt",
    "minecraft:diamond_sword": "Diamantschwert",
    "minecraft:ward_armor_trim_smithing_template": "Ward-Rüstungsbesatz",
    "minecraft:ghast_tear": "Ghast-Träne",
    "minecraft:end_crystal": "Endkristall",
    "minecraft:trident": "Dreizack",
    "minecraft:gold_ore": "Golderz",
    "minecraft:disc_fragment_5": "Plattenfragment",
    "minecraft:tnt": "TNT",
    "minecraft:fire_charge": "Feuerkugel",
    "minecraft:wither_skeleton_skull": "Witherskelett-Schädel",
    "minecraft:lava_bucket": "Lavaeimer",
    "minecraft:diamond_chestplate": "Diamantbrustpanzer",
    "minecraft:enchanted_book": "Verzaubertes Buch (Schutz empfohlen)",
    "minecraft:totem_of_undying": "Totem der Unsterblichkeit",
    "minecraft:ominous_bottle": "Unheilvolle Flasche",
    "minecraft:amethyst_shard": "Amethystscherbe",
    "minecraft:spider_eye": "Spinnenauge",
    "minecraft:wind_charge": "Windkugel",
    "minecraft:echo_shard": "Echoscherbe",
    "minecraft:rabbit_foot": "Hasenpfote",
    "minecraft:diamond_boots": "Diamantstiefel",
    "minecraft:prismarine_shard": "Prismarinscherbe",
    "minecraft:sponge": "Schwamm",
    "minecraft:conduit": "Aquisitor",
    "minecraft:coast_armor_trim_smithing_template": "Coast-Rüstungsbesatz",
    "minecraft:tide_armor_trim_smithing_template": "Tide-Rüstungsbesatz",
    "minecraft:water_bucket": "Wassereimer",
}

# Effects an admin can assign: id -> (German name, description)
EFFECTS = {
    "none": ("Keine Wirkung", "Der Effekt gibt keine Dauerwirkung."),
    "speed": ("Schnelligkeit", "Schneller laufen."),
    "haste": ("Eile", "Schneller abbauen."),
    "strength": ("Stärke", "Mehr Nahkampfschaden."),
    "jump_boost": ("Sprungkraft", "Höher springen, weniger Fallschaden."),
    "fire_resistance": ("Feuerresistenz", "Immun gegen Feuer und Lava."),
    "health_boost": ("Gesundheitsschub", "Mehr maximale Herzen."),
    "regeneration": ("Regeneration", "Leben regeneriert sich laufend."),
    "resistance": ("Resistenz", "Weniger Schaden aus allen Quellen."),
    "water_breathing": ("Wasseratmung", "Unter Wasser atmen."),
    "night_vision": ("Nachtsicht", "Im Dunkeln alles hell sehen."),
    "absorption": ("Absorption", "Goldene Extra-Herzen."),
    "slow_falling": ("Sanfter Fall", "Langsam fallen, kein Fallschaden."),
}

# Special attacks: id -> (German name, description)
ATTACKS = {
    "none": ("Kein Angriff", "Rechtsklick macht nichts."),
    "dash": (
        "Dash",
        "Schleudert dich wie ein Riptide-Dreizack 30 Blöcke in Blickrichtung (auch nach oben oder unten), "
        "ohne Partikel und Sound – immer gleich weit, egal welche Rüstung du trägst. Danach kein Fallschaden.",
    ),
    "ring": (
        "Kraftring",
        "Ein Ring aus Netherite-Schwertern fliegt von dir nach außen (bis 10 Blöcke). Jedes getroffene Wesen "
        "bekommt 5 Herzen Schaden – auch durch volle Netherite-Rüstung.",
    ),
    "fortress": (
        "Bollwerk",
        "3 Sekunden Resistenz V (unverwundbar) und Langsamkeit. Eine Explosion so stark wie ein Endkristall "
        "(ohne Feuer) schleudert Gegner weg und zerstört Blöcke – sogar Obsidian und Bedrock. Du selbst bekommst keinen Schaden.",
    ),
    "comets": (
        "Kometenhagel",
        "8 Kometen erscheinen im Ring 10 Blöcke über dir und stürzen herab. Beim Aufprall gibt es eine große "
        "Explosion, alles im Umkreis von 4 Blöcken bekommt zusätzlich 4 Herzen Schaden, und es bleibt fließende Lava. "
        "Du selbst bekommst keinen Schaden.",
    ),
    "aegis": (
        "Lebensschild",
        "Baut 10 Sekunden lang eine geschlossene Kuppel aus Schilden um dich. Darin bekommst du "
        "Regeneration III, Sättigung und Sofortheilung. Gegner kommen nicht durch das Schild: Wer es berührt, "
        "bekommt 2 Herzen Schaden und wird weggeschleudert. Schläge und Pfeile prallen ab; am Ende werden alle "
        "Gegner 20 Blöcke weggeschleudert.",
    ),
    "automace": (
        "Auto-Mace",
        "Schleudert dich 30 Blöcke hoch, dann 5 Sekunden sanfter Fall (am Handy/Tablet mit Fadenkreuz). Schaust "
        "du auf einen Gegner, wirst du genau auf ihn gedasht. Mit Mace in der Hotbar gibt es Smash-Schaden nach "
        "Fallhöhe, ohne Mace normalen Dash-Schaden. Währenddessen kannst du nicht normal zuschlagen. Kein Fallschaden.",
    ),
    "bubble": (
        "Wasserblase",
        "Eine sichtbare Wasserblase umhüllt 10 Sekunden lang den Gegner (auch Spieler), den du anschaust (sonst den "
        "nächsten). Sie schwebt leicht nach oben und wabert etwas herum. Er bekommt jede Sekunde 2 Herzen Schaden, kann nicht entkommen, nicht schlagen und nicht essen. "
        "Du kannst in die Blase hineinschlagen (4 Herzen pro Schlag), bis 13 Blöcke weit.",
    ),
}

# Boost-ups (sneak + short right-click): id -> (German name, description)
BOOSTS = {
    "none": ("Kein Boost", "Schleichen + Rechtsklick macht nichts."),
    "effect": ("Wirkungs-Boost", "Gibt kurz eine sehr starke Wirkung."),
    "doublejump": ("Doppelsprung", "In der Luft noch einmal springen: einmal springen und in der Luft ein zweites Mal."),
    "vein": ("3×3-Abbau", "Jeder abgebaute Block baut die 3×3-Fläche um ihn mit ab (nicht Bedrock)."),
    "lava": (
        "Lavaschwimmer",
        "In Lava so schnell wie mit Wasserläufer im Wasser (du steuerst wie beim Laufen, Springen = nach oben), "
        "Feuerresistenz, und jeder Gegner im Umkreis von 5 Blöcken brennt.",
    ),
    "rain": ("Regenmacher", "Das Wetter wird auf Regen gestellt."),
}

FRAME = {"G": "minecraft:gold_ingot", "D": "minecraft:diamond"}

# The 7 relics, recipes as on the design sheets (read row by row, top to bottom).
# "amplifiers": effect amplifier per level, when it is not simply level - 1 (-1 = no effect).
# "boost": the boost-up (sneak + right-click), usable from level 1.
RELICS = [
    {
        "key": "speed", "name": "Speedeffect", "effect": "speed", "max_level": 3,
        "attack": "dash", "cooldown": 30, "colour": (90, 230, 230),
        "boost": {"type": "effect", "effect": "speed", "amplifier": 5, "duration": 60, "cooldown": 60},
        "pattern": ["RFR", "NBN", "LTL"],
        "ingredients": {
            "R": "minecraft:firework_rocket", "F": "minecraft:flow_armor_trim_smithing_template",
            "N": "minecraft:nautilus_shell", "B": "minecraft:glass_bottle",
            "L": "minecraft:diamond_leggings", "T": "minecraft:bolt_armor_trim_smithing_template",
        },
    },
    {
        "key": "strength", "name": "Strengtheffect", "effect": "strength", "max_level": 2,
        "attack": "ring", "cooldown": 60, "colour": (200, 40, 40),
        "boost": {"type": "effect", "effect": "strength", "amplifier": 2, "duration": 10, "cooldown": 120},
        "pattern": ["AWS", "TBT", "CDC"],
        "ingredients": {
            "A": "minecraft:diamond_axe", "W": "minecraft:ward_armor_trim_smithing_template",
            "S": "minecraft:diamond_sword", "T": "minecraft:ghast_tear", "B": "minecraft:glass_bottle",
            "C": "minecraft:end_crystal", "D": "minecraft:trident",
        },
    },
    {
        "key": "haste", "name": "Hasteeffect", "effect": "haste", "max_level": 5,
        "attack": "fortress", "cooldown": 60, "colour": (250, 210, 40),
        "boost": {"type": "vein", "duration": 20, "cooldown": 120},
        "pattern": ["POP", "FBF", "XOX"],
        "ingredients": {
            "P": "minecraft:diamond_pickaxe", "O": "minecraft:gold_ore", "F": "minecraft:disc_fragment_5",
            "B": "minecraft:glass_bottle", "X": "minecraft:tnt",
        },
    },
    {
        "key": "fire", "name": "Fireresistanceeffect", "effect": "fire_resistance", "max_level": 2,
        "amplifiers": [0, 0],  # fire resistance has no stronger level; level 2 unlocks the attack
        "attack": "comets", "cooldown": 60, "colour": (255, 120, 20),
        "boost": {"type": "lava", "duration": 20, "cooldown": 120},
        "pattern": ["CRC", "SBS", "LRL"],
        "ingredients": {
            "C": "minecraft:fire_charge", "R": "minecraft:blaze_rod", "S": "minecraft:wither_skeleton_skull",
            "B": "minecraft:glass_bottle", "L": "minecraft:lava_bucket",
        },
    },
    {
        # Up to 30 hearts in 5 levels. Health boost only works in 2-heart steps, so the sheet's
        # 10 -> 15 -> 20 -> 25 -> 30 becomes 10 -> 16 -> 20 -> 26 -> 30 hearts.
        "key": "health", "name": "Healtheffect", "effect": "health_boost", "max_level": 5,
        "amplifiers": [-1, 2, 4, 7, 9],
        "attack": "aegis", "cooldown": 60, "colour": (255, 105, 180),
        "boost": {"type": "effect", "effect": "health_boost", "amplifier": 24, "duration": 20, "cooldown": 120},
        "pattern": ["CPC", "TBT", "AOA"],
        "ingredients": {
            "C": "minecraft:diamond_chestplate", "P": "minecraft:enchanted_book", "T": "minecraft:totem_of_undying",
            "B": "minecraft:glass_bottle", "A": "minecraft:golden_apple", "O": "minecraft:ominous_bottle",
        },
    },
    {
        "key": "jump", "name": "Jumpboosteffect", "effect": "jump_boost", "max_level": 4,
        "attack": "automace", "cooldown": 60, "colour": (120, 200, 255),
        "boost": {"type": "doublejump", "duration": 15, "cooldown": 120},
        "pattern": ["WEW", "RBR", "DED"],
        "ingredients": {
            "W": "minecraft:wind_charge", "E": "minecraft:echo_shard", "R": "minecraft:rabbit_foot",
            "B": "minecraft:glass_bottle", "D": "minecraft:diamond_boots",
        },
    },
    {
        "key": "water", "name": "Waterbreathingeffect", "effect": "water_breathing", "max_level": 3,
        "amplifiers": [0, 0, 0],  # water breathing has no stronger level
        "attack": "bubble", "cooldown": 60, "colour": (40, 110, 230),
        "boost": {"type": "rain", "duration": 30, "cooldown": 120},
        "pattern": ["PSP", "CBC", "OWT"],
        "ingredients": {
            "P": "minecraft:prismarine_shard", "S": "minecraft:sponge", "C": "minecraft:conduit",
            "B": "minecraft:glass_bottle", "O": "minecraft:coast_armor_trim_smithing_template",
            "W": "minecraft:water_bucket", "T": "minecraft:tide_armor_trim_smithing_template",
        },
    },
]

# Stealing bottle: a water bottle + Amethyst Shard in the brewing stand gives an Amethysed Bottle; the
# Amethysed Bottle + spider eyes at the crafting table give the Stealing bottle. More spider eyes = longer
# Stealing ("spider_eyes"[i] eyes -> "minutes"[i] minutes). Drinking it lets you steal the effect of the
# next player you kill.
STEALING = {"name": "Stealing", "minutes": [1, 2, 3], "spider_eyes": [2, 3, 4], "drink_seconds": 1.6}
AMETHYST_BOTTLE = {"id": "amethyst_bottle", "name": "Amethysed Bottle"}
ROMAN = ["I", "II", "III", "IV", "V"]


def stealing_id(level):
    """Item name of the Stealing bottle of this length (1 = shortest)."""
    return f"stealing_{level}"

DIADEM = {
    "name": "Diadem",
    "pattern": ["GHG", "HEH", "GHG"],
    "ingredients": {"G": "minecraft:gold_ingot", "H": "minecraft:player_head", "E": "minecraft:ender_eye"},
}


# The Netherite Mace exists once per world (behavior_pack/scripts/netheritemace.js). The core has the same
# ingredients as the vanilla netherite ingot, so its ring shape needs priority over that shapeless recipe.
NETHERITE_CORE = {
    "id": "netherite_core", "name": "Netherite Core", "priority": -1,
    "pattern": ["SGS", "G G", "SGS"],
    "ingredients": {"S": "minecraft:netherite_scrap", "G": "minecraft:gold_ingot"},
    "unlock": "minecraft:netherite_scrap",
}
NETHERITE_MACE = {
    "id": "netherite_mace", "name": "Netherite Mace", "priority": 0,
    "pattern": ["C", "R"],
    "ingredients": {"C": "craftedeffects:netherite_core", "R": "minecraft:blaze_rod"},
    "unlock": "craftedeffects:netherite_core",
}


def hearts(relic, level):
    """Total hearts with a health boost relic at this level (10 normal + 2 per amplifier step)."""
    amplifier = (relic.get("amplifiers") or list(range(relic["max_level"])))[level - 1]
    return 10 + 2 * (amplifier + 1)


def boost_text(relic):
    boost = relic["boost"]
    if boost["type"] == "effect":
        name = EFFECTS[boost["effect"]][0]
        if boost["effect"] == "health_boost":
            label = f"{name} ({10 + 2 * (boost['amplifier'] + 1)} Herzen)"
        else:
            label = f"{name} {roman(boost['amplifier'] + 1)}"
    else:
        label = BOOSTS[boost["type"]][0]
    return f"{label} für {boost['duration']} s"


def relic_id(relic):
    return f"relic_{relic['key']}"


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def recipe_items(pattern, ingredients):
    """All ingredient ids of a recipe, one entry per used slot (for refunds)."""
    return [ingredients[c] for row in pattern for c in row if c != " "]


def roman(number):
    values = [(10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
    out = ""
    for value, letter in values:
        while number >= value:
            out += letter
            number -= value
    return out


# ---------------------------------------------------------------- textures

def png_bytes(pixels, size=16):
    raw = b"".join(b"\x00" + b"".join(bytes(px) for px in row) for row in pixels)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def shades(colour):
    r, g, b = colour
    light = (min(255, r + 90), min(255, g + 90), min(255, b + 90), 255)
    return light, (r, g, b, 255), (r * 3 // 5, g * 3 // 5, b * 3 // 5, 255)


def relic_texture(colour):
    """Gold amulet with a coloured gem: chain on top, shaded gem in the middle."""
    clear = (0, 0, 0, 0)
    gold, gold_dark = (255, 215, 80, 255), (170, 120, 30, 255)
    light, mid, dark = shades(colour)
    pixels = [[clear] * 16 for _ in range(16)]
    for x, y in [(5, 0), (10, 0), (5, 1), (10, 1), (6, 2), (9, 2), (6, 3), (9, 3), (7, 4), (8, 4)]:
        pixels[y][x] = gold
    cx, cy = 7.5, 10.0
    for y in range(4, 16):
        for x in range(16):
            dist = abs(x - cx) + abs(y - cy)
            if dist <= 6.0:
                pixels[y][x] = gold_dark if dist > 5.0 else gold
            if dist <= 4.5:
                pixels[y][x] = light if (x - cx) + (y - cy) < -1.5 else mid if (x - cx) + (y - cy) < 1.5 else dark
    pixels[8][6] = (255, 255, 255, 255)
    return png_bytes(pixels)


def diadem_texture():
    """Golden crown with three purple gems."""
    clear = (0, 0, 0, 0)
    gold, gold_light, gold_dark = (255, 205, 60, 255), (255, 240, 150, 255), (175, 120, 25, 255)
    gem_light, gem, gem_dark = shades((150, 60, 210))
    pixels = [[clear] * 16 for _ in range(16)]
    for x in range(1, 15):  # band
        for y in range(9, 14):
            pixels[y][x] = gold_dark if y == 13 or x in (1, 14) else gold
        pixels[9][x] = gold_light
    for peak in (2, 7, 8, 13):  # spikes
        for y in range(4, 9):
            width = (y - 4) // 2
            for x in range(peak - width, peak + width + 1):
                if 0 <= x < 16:
                    pixels[y][x] = gold
        pixels[3][peak] = gold_light
    for gx in (4, 8, 11):  # gems in the band
        pixels[11][gx], pixels[11][gx - 1] = gem, gem_light
        pixels[12][gx], pixels[12][gx - 1] = gem_dark, gem
    return png_bytes(pixels)


def stealing_texture(liquid_colours=((150, 30, 70, 255), (200, 70, 120, 255), (80, 10, 45, 255))):
    """Bottle with a dark red-purple potion and an amethyst stopper (placeholder until the Pixelstation one exists)."""
    clear = (0, 0, 0, 0)
    glass, glass_light = (40, 30, 50, 255), (200, 200, 220, 255)
    liquid, liquid_light, liquid_dark = liquid_colours
    stopper, stopper_dark = (170, 110, 230, 255), (110, 60, 170, 255)
    pixels = [[clear] * 16 for _ in range(16)]
    for y in range(2, 5):  # stopper
        for x in range(6, 10):
            pixels[y][x] = stopper if x < 8 else stopper_dark
    for y in range(5, 8):  # neck
        pixels[y][6], pixels[y][9] = glass, glass
        pixels[y][7], pixels[y][8] = glass_light, liquid_light if y > 5 else glass_light
    for y in range(8, 15):  # round body
        half = 4 if 9 <= y <= 13 else 3
        left, right = 8 - half - 1, 8 + half
        pixels[y][left], pixels[y][right] = glass, glass
        for x in range(left + 1, right):
            pixels[y][x] = liquid_dark if y >= 13 else liquid
        if y in (9, 10):
            pixels[y][left + 1] = liquid_light
    for x in range(5, 11):
        pixels[15][x] = glass
    pixels[10][10], pixels[11][10] = glass_light, glass_light  # shine
    return png_bytes(pixels)


def amethyst_bottle_texture():
    """The same bottle with a light amethyst-purple liquid."""
    return stealing_texture(((160, 100, 220, 255), (210, 170, 245, 255), (100, 55, 160, 255)))


def netherite_core_texture():
    """Dark netherite block core with a gold frame."""
    clear = (0, 0, 0, 0)
    light, mid, dark = (110, 100, 105, 255), (72, 64, 68, 255), (44, 38, 42, 255)
    gold, gold_dark = (250, 205, 70, 255), (175, 120, 25, 255)
    pixels = [[clear] * 16 for _ in range(16)]
    for y in range(3, 13):
        for x in range(3, 13):
            edge = x in (3, 12) or y in (3, 12)
            pixels[y][x] = (light if x == 3 or y == 3 else dark) if edge else mid
    for x, y in [(3, 3), (4, 3), (3, 4), (12, 3), (11, 3), (12, 4), (3, 12), (3, 11), (4, 12), (12, 12), (11, 12), (12, 11)]:
        pixels[y][x] = gold if y < 8 else gold_dark
    for y in range(6, 10):
        for x in range(6, 10):
            pixels[y][x] = gold if x + y < 15 else gold_dark
    return png_bytes(pixels)


def netherite_mace_texture():
    """Mace with a dark netherite head and a blaze rod as handle."""
    clear = (0, 0, 0, 0)
    light, mid, dark = (110, 100, 105, 255), (72, 64, 68, 255), (44, 38, 42, 255)
    rod, rod_dark = (255, 190, 50, 255), (190, 110, 20, 255)
    pixels = [[clear] * 16 for _ in range(16)]
    for i in range(8):  # handle from bottom left to the head
        pixels[14 - i][1 + i], pixels[14 - i][2 + i] = rod, rod_dark
    for y in range(1, 9):  # head
        for x in range(7, 15):
            pixels[y][x] = light if x == 7 or y == 1 else dark if x == 14 or y == 8 else mid
    for x, y in [(10, 4), (11, 4), (10, 5), (11, 5)]:
        pixels[y][x] = rod
    return png_bytes(pixels)


# ---------------------------------------------------------------- effect entities

def fx_behavior(identifier):
    """Purely visual entity: no gravity, no collision, cannot be hurt; the script moves and removes it."""
    return {
        "format_version": "1.21.90",
        "minecraft:entity": {
            "description": {"identifier": identifier, "is_spawnable": False, "is_summonable": True},
            "components": {
                "minecraft:physics": {"has_gravity": False, "has_collision": False},
                "minecraft:collision_box": {"width": 0.1, "height": 0.1},
                "minecraft:damage_sensor": {"triggers": {"cause": "all", "deals_damage": "no"}},
                "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
                "minecraft:knockback_resistance": {"value": 1.0},
                "minecraft:fire_immune": True,
                "minecraft:type_family": {"family": ["inanimate", "craftedeffects_fx"]},
            },
        },
    }


def fx_client(identifier, texture, geometry, material="entity_alphatest", animation=None):
    client = {
        "format_version": "1.10.0",
        "minecraft:client_entity": {
            "description": {
                "identifier": identifier,
                "materials": {"default": material},
                "textures": {"default": texture},
                "geometry": {"default": geometry},
                "render_controllers": ["controller.render.default"],
            }
        },
    }
    if animation:
        client["minecraft:client_entity"]["description"].update(
            animations={"idle": animation}, scripts={"animate": ["idle"]})
    return client


def geometry_file(identifier, width, height, bones, bounds=(8, 6)):
    return {
        "format_version": "1.12.0",
        "minecraft:geometry": [{
            "description": {
                "identifier": identifier, "texture_width": width, "texture_height": height,
                "visible_bounds_width": bounds[0], "visible_bounds_height": bounds[1],
                "visible_bounds_offset": [0, bounds[1] / 2 - 1 if bounds[1] % 2 else bounds[1] // 2 - 1, 0],
            },
            "bones": bones,
        }],
    }


def sword_geometry():
    """One flat netherite sword (16x16 item texture), tip turned forward."""
    return geometry_file("geometry.craftedeffects.sword_fx", 16, 16, [{
        "name": "sword", "pivot": [0, 8, 0], "rotation": [45, 0, 0],
        "cubes": [{
            "origin": [0, 0, -8], "size": [0, 16, 16],
            "uv": {
                "east": {"uv": [0, 0], "uv_size": [16, 16]},
                "west": {"uv": [16, 0], "uv_size": [-16, 16]},
            },
        }],
    }])


DOME_RADIUS = 55  # pixels, about 3.5 blocks; must match AEGIS_RADIUS in behavior_pack/scripts/attacks.js
DOME_CENTRE = 12  # pixels above the feet; must match AEGIS_CENTER_HEIGHT in attacks.js
SHIELD_W, SHIELD_H = 12, 22  # one vanilla shield face on the 64x64 shield texture
# One entry per row, from bottom to top: (elevation, number of shields, start angle, twist), angles in degrees.
# These values belong together: they were searched so that no shield cuts into another one and no gap
# stays open. The twist lets every shield overlap its neighbour like a fish scale; it grows towards
# the top, where the shields move closer together.
DOME_ROWS = [(0, 32, 0, 8), (21.3, 31, 8.71, 9), (41.8, 26, 3.46, 11), (61.3, 18, 5, 14)]
DOME_TILT = 14  # leans every shield like a roof tile: lower edge out, upper edge in
LID_SCALE = 1.75  # the two shields on top are enlarged to cover the opening


def shield_dome_geometry():
    """A closed half sphere of vanilla shields that overlap like fish scales.

    Four rows of tilted shields form the wall, two enlarged shields lie side by side ON the upper rim
    as a lid. Every shield turns around its own centre, so it can be moved on its own.
    """
    import math

    def rotation(axis, degrees):
        c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
        return [[1, 0, 0], [0, c, -s], [0, s, c]] if axis == "x" else [[c, 0, s], [0, 1, 0], [-s, 0, c]]

    def mul(a, b):
        return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]

    bones = [{"name": "root", "pivot": [0, 0, 0]}]
    rim = 0  # highest point of the wall
    for elevation, count, start, twist in DOME_ROWS:
        for i in range(count):
            place = mul(rotation("y", start + 360 * i / count), rotation("x", elevation))
            x, y, z = (-DOME_RADIUS * place[axis][2] for axis in range(3))
            y += DOME_CENTRE
            m = mul(place, mul(rotation("y", twist), rotation("x", DOME_TILT)))
            rim = max(rim, y + sum(abs(m[1][k]) * half for k, half in enumerate((SHIELD_W / 2, SHIELD_H / 2, 0.5))))
            # Bedrock applies X, then Y, then Z, and mirrors the X axis (so X and Y angles change sign).
            angles = (-math.atan2(m[2][1], m[2][2]), math.asin(m[2][0]), math.atan2(m[1][0], m[0][0]))
            pivot = [round(-x, 3), round(y, 3), round(z, 3)]
            bones.append({
                "name": f"shield{len(bones) - 1}", "parent": "root", "pivot": pivot,
                "rotation": [round(math.degrees(angle), 3) for angle in angles],
                "cubes": [{"origin": [round(pivot[0] - SHIELD_W / 2, 3), round(pivot[1] - SHIELD_H / 2, 3),
                                      round(pivot[2] - 0.5, 3)],
                           "size": [SHIELD_W, SHIELD_H, 1], "uv": [0, 0]}],
            })

    # The lid: same shield, enlarged (so it needs its own UV per side), front face up.
    width, height = SHIELD_W * LID_SCALE, SHIELD_H * LID_SCALE
    lid_uv = {
        "north": {"uv": [1, 1], "uv_size": [SHIELD_W, SHIELD_H]},
        "south": {"uv": [14, 1], "uv_size": [SHIELD_W, SHIELD_H]},
        "east": {"uv": [0, 1], "uv_size": [1, SHIELD_H]},
        "west": {"uv": [13, 1], "uv_size": [1, SHIELD_H]},
        "up": {"uv": [1, 0], "uv_size": [SHIELD_W, 1]},
        "down": {"uv": [13, 0], "uv_size": [SHIELD_W, 1]},
    }
    for index, side in enumerate((-1, 1)):
        pivot = [side * width / 2, round(rim + 0.55, 3), 0]
        bones.append({
            "name": f"lid{index}", "parent": "root", "pivot": pivot, "rotation": [-90, 0, 0],
            "cubes": [{"origin": [round(pivot[0] - width / 2, 3), round(pivot[1] - height / 2, 3), -0.5],
                       "size": [width, height, 1], "uv": lid_uv}],
        })
    return geometry_file("geometry.craftedeffects.shield_dome", 64, 64, bones, bounds=(10, 7))


BUBBLE_SIZE = 48  # pixels = 3 blocks; a player (1.8 blocks) fits inside
BUBBLE_TEXTURE = "textures/entity/craftedeffects_bubble"


def bubble_geometry():
    """An upscaled, see-through diamond block around the trapped creature (centre 0.9 blocks above the feet).

    Six flat sides (zero thickness), so the block is seen from outside and from inside alike.
    """
    half = BUBBLE_SIZE / 2
    centre = 14
    low, high = centre - half, centre + half
    face = {"uv": [0, 0], "uv_size": [16, 16]}
    uv = {side: dict(face) for side in ("north", "south", "east", "west", "up", "down")}
    sides = [
        ([-half, low, -half], [BUBBLE_SIZE, BUBBLE_SIZE, 0]),  # north
        ([-half, low, half], [BUBBLE_SIZE, BUBBLE_SIZE, 0]),  # south
        ([-half, low, -half], [0, BUBBLE_SIZE, BUBBLE_SIZE]),  # west
        ([half, low, -half], [0, BUBBLE_SIZE, BUBBLE_SIZE]),  # east
        ([-half, low, -half], [BUBBLE_SIZE, 0, BUBBLE_SIZE]),  # bottom
        ([-half, high, -half], [BUBBLE_SIZE, 0, BUBBLE_SIZE]),  # top
    ]
    bones = [{"name": "root", "pivot": [0, centre, 0],
              "cubes": [{"origin": origin, "size": size, "uv": uv} for origin, size in sides]}]
    return geometry_file("geometry.craftedeffects.bubble", 16, 16, bones, bounds=(4, 4))


BUBBLE_ANIMATION = "animation.craftedeffects.bubble.wobble"


def bubble_animation():
    """The bubble wobbles like jelly: each axis swells and shrinks at its own speed, and it tilts a little."""
    return {
        "format_version": "1.8.0",
        "animations": {BUBBLE_ANIMATION: {
            "loop": True,
            "bones": {"root": {
                "scale": ["1.0 + math.sin(query.life_time * 200) * 0.06",
                          "1.0 + math.sin(query.life_time * 200 + 180) * 0.06",
                          "1.0 + math.sin(query.life_time * 170 + 90) * 0.06"],
                "rotation": ["math.sin(query.life_time * 110) * 4", 0, "math.sin(query.life_time * 90 + 60) * 4"],
            }},
        }},
    }


def bubble_texture():
    """A diamond block, but brighter and 50 % see-through: light cyan with white shine and a darker rim."""
    alpha = 128  # 50 % of 255
    base, light, shine, dark, rim = (165, 250, 245), (215, 255, 252), (250, 255, 255), (110, 225, 225), (85, 200, 210)
    pixels = []
    for y in range(16):
        row = []
        for x in range(16):
            if x in (0, 15) or y in (0, 15):
                colour = rim
            elif (x + y) % 7 == 0:
                colour = shine
            elif (x + y) % 7 == 1 or (x - y) % 9 == 0:
                colour = light
            elif (x * 3 + y * 5) % 11 == 0:
                colour = dark
            else:
                colour = base
            row.append((*colour, alpha))
        pixels.append(row)
    for x, y in ((2, 2), (3, 2), (2, 3), (12, 12)):  # corner shine like on the vanilla block
        pixels[y][x] = (*shine, alpha)
    return png_bytes(pixels)


# Stealing particles: the vanilla Raid Omen particle (minecraft:raid_omen_emitter, same shape and
# motion), recoloured from red to amethyst. Must match STEALING_PARTICLE in behavior_pack/scripts/stealing.js.
STEALING_PARTICLE = "craftedeffects:stealing_omen"
STEALING_PARTICLE_TEXTURE = "textures/particle/craftedeffects_stealing_omen"


def stealing_particle_texture():
    """The 5x5 Raid Omen sprite with amethyst colours instead of red."""
    clear, light, dark = (0, 0, 0, 0), (207, 160, 243, 255), (141, 92, 198, 255)
    rows = [".LLL.", "LLLDD", "L.D.D", ".LDD.", ".D.D."]
    return png_bytes([[{".": clear, "L": light, "D": dark}[c] for c in row] for row in rows], size=5)


def stealing_particle():
    return {
        "format_version": "1.26.10",
        "particle_effect": {
            "description": {
                "identifier": STEALING_PARTICLE,
                "basic_render_parameters": {"material": "particles_alpha", "texture": STEALING_PARTICLE_TEXTURE},
            },
            "components": {
                "minecraft:emitter_lifetime_once": {},
                "minecraft:emitter_rate_instant": {"num_particles": 3},
                "minecraft:emitter_shape_custom": {
                    "direction": ["Math.random(-0.25, 0.25)", "Math.random(0, 1)", "Math.random(-0.25, 0.25)"],
                },
                "minecraft:particle_appearance_billboard": {
                    "size": [0.125, 0.125],
                    "facing_camera_mode": "lookat_xyz",
                    "direction": {"mode": "derive_from_velocity", "custom_direction": [0, 0, 0],
                                  "min_speed_threshold": 0.1},
                    "uv": {"texture_width": 16, "texture_height": 16, "uv": [0, 0], "uv_size": [16, 16]},
                },
                "minecraft:particle_appearance_lighting": {},
                "minecraft:particle_initial_speed": "(Math.random(0, 1) + Math.random(0, 1) + 1) * 0.55",
                "minecraft:particle_lifetime_expression": {"max_lifetime": "Math.random(0.85, 1.35)"},
                "minecraft:particle_motion_collision": {
                    "collision_drag": 1, "coefficient_of_restitution": 1, "collision_radius": 0.01,
                    "expire_on_contact": True, "events": [],
                },
                "minecraft:particle_motion_dynamic": {
                    "linear_acceleration": [
                        "(variable.particle_random_1 * 2 - 1)*0.5 - (variable.particle_age * 0.4) * 2.5",
                        "1 + (0.08 * variable.particle_age) - (variable.particle_age * 0.4) * 1.5",
                        "(variable.particle_random_2 * 2 - 1)*0.5 - (variable.particle_age * 0.4) * 2.5",
                    ],
                },
            },
        },
    }


FX_ENTITIES = [
    ("sword_fx", "textures/items/netherite_sword", "geometry.craftedeffects.sword_fx", sword_geometry, "entity_alphatest"),
    ("shield_dome", "textures/entity/shield", "geometry.craftedeffects.shield_dome", shield_dome_geometry,
     "entity_alphatest"),
    ("bubble", BUBBLE_TEXTURE, "geometry.craftedeffects.bubble", bubble_geometry, "entity_alphablend"),
]

# Touch players have no crosshair: during the Auto-Mace the script sends this (invisible) title
# and the HUD shows the vanilla crosshair in the middle of the screen while it is the current title.
# The vanilla title box would still draw its black background above the crosshair, so the title is
# hidden while this text is shown.
CROSSHAIR_TITLE = "§c§e§r"


def hud_screen():
    return {
        "namespace": "hud",
        "hud_title_text": {
            "bindings": [
                {"binding_name": "#hud_title_text_string"},
                {
                    "binding_type": "view",
                    "source_property_name": f"(not (#hud_title_text_string = '{CROSSHAIR_TITLE}'))",
                    "target_property_name": "#visible",
                },
            ],
        },
        "root_panel": {
            "modifications": [{
                "array_name": "controls",
                "operation": "insert_back",
                "value": [{"ce_crosshair@hud.ce_crosshair": {}}],
            }],
        },
        "ce_crosshair": {
            "type": "image",
            "texture": "textures/ui/cross_hair",
            "size": [16, 16],
            "layer": 60,
            "anchor_from": "center",
            "anchor_to": "center",
            "bindings": [
                {"binding_name": "#hud_title_text_string"},
                {
                    "binding_type": "view",
                    "source_property_name": f"(#hud_title_text_string = '{CROSSHAIR_TITLE}')",
                    "target_property_name": "#visible",
                },
            ],
        },
    }


# ---------------------------------------------------------------- packs

def item_json(full_id, texture_key, custom_component, stack, glint):
    components = {
        "minecraft:display_name": {"value": f"item.{full_id}.name"},
        "minecraft:icon": {"textures": {"default": texture_key}},
        "minecraft:max_stack_size": stack,
        "minecraft:rarity": "epic",
    }
    if custom_component:
        components[f"{NAMESPACE}:{custom_component}"] = {}
    if glint:
        components["minecraft:glint"] = True
    if custom_component == "relic":
        components["minecraft:allow_off_hand"] = {"value": True}
        # Holding right-click for 5 s (while sneaking) switches the permanent effect on/off.
        components["minecraft:use_modifiers"] = {"use_duration": 5, "movement_modifier": 1.0}
    if custom_component == "stealing":
        # Drunk like a potion; the custom component (onConsume) starts the Stealing time.
        components["minecraft:food"] = {"can_always_eat": True, "nutrition": 0, "saturation_modifier": 0}
        components["minecraft:use_animation"] = "drink"
        components["minecraft:use_modifiers"] = {"use_duration": STEALING["drink_seconds"], "movement_modifier": 0.35}
    return {
        "format_version": ITEM_FORMAT,
        "minecraft:item": {
            "description": {"identifier": full_id, "menu_category": {"category": "equipment"}},
            "components": components,
        },
    }


def recipe_json(full_id, pattern, ingredients, unlock_item):
    return {
        "format_version": RECIPE_FORMAT,
        "minecraft:recipe_shaped": {
            "description": {"identifier": f"{full_id}_recipe"},
            "tags": ["crafting_table"],
            "pattern": pattern,
            "key": {symbol: {"item": item} for symbol, item in ingredients.items()},
            "unlock": [{"item": unlock_item}],
            "result": {"item": full_id, "count": 1},
        },
    }


def amethyst_bottle_recipe_json():
    """Brewing stand: water bottle (bottom) + Amethyst Shard as reagent (top) -> Amethysed Bottle."""
    full_id = f"{NAMESPACE}:{AMETHYST_BOTTLE['id']}"
    return {
        "format_version": "1.12",
        "minecraft:recipe_brewing_container": {
            "description": {"identifier": f"{full_id}_brewing"},
            "tags": ["brewing_stand"],
            "input": "minecraft:potion",
            "reagent": "minecraft:amethyst_shard",
            "output": full_id,
        },
    }


def stealing_recipe_json(level):
    """Crafting table, shapeless: Amethysed Bottle + spider eyes (more eyes = longer Stealing)."""
    full_id = f"{NAMESPACE}:{stealing_id(level)}"
    eyes = STEALING["spider_eyes"][level - 1]
    return {
        "format_version": RECIPE_FORMAT,
        "minecraft:recipe_shapeless": {
            "description": {"identifier": f"{full_id}_recipe"},
            "tags": ["crafting_table"],
            "ingredients": [
                {"item": f"{NAMESPACE}:{AMETHYST_BOTTLE['id']}"},
                {"item": "minecraft:spider_eye", "count": eyes},
            ],
            "unlock": [{"item": f"{NAMESPACE}:{AMETHYST_BOTTLE['id']}"}],
            "result": {"item": full_id, "count": 1},
        },
    }


def generate_packs():
    for folder in (BP_DIR / "items", BP_DIR / "recipes", BP_DIR / "entities", RP_DIR / "textures" / "items",
                   RP_DIR / "entity", RP_DIR / "models" / "entity"):
        for old in folder.glob("*"):
            if old.is_file():
                old.unlink()

    texture_data = {}
    lang_lines = ["## Generated by scripts/generate_content.py"]

    entries = [(relic_id(r), r["name"], relic_texture(r["colour"]), "relic", 1, True, r) for r in RELICS]
    entries.append(("diadem", DIADEM["name"], diadem_texture(), "diadem", 16, False, DIADEM))
    for item_name, display, texture, component, stack, glint, source in entries:
        full_id = f"{NAMESPACE}:{item_name}"
        texture_key = f"{NAMESPACE}_{item_name}"
        write_json(BP_DIR / "items" / f"{item_name}.json", item_json(full_id, texture_key, component, stack, glint))
        if "pattern" in source:
            unlock = source["ingredients"][source["pattern"][1][1]]  # the centre ingredient unlocks the recipe
            write_json(BP_DIR / "recipes" / f"{item_name}.json",
                       recipe_json(full_id, source["pattern"], source["ingredients"], unlock))
        texture_path = RP_DIR / "textures" / "items" / f"{item_name}.png"
        texture_path.parent.mkdir(parents=True, exist_ok=True)
        custom = ART_DIR / f"{item_name}.png"
        texture_path.write_bytes(custom.read_bytes() if custom.is_file() else texture)
        texture_data[texture_key] = {"textures": f"textures/items/{item_name}"}
        lang_lines.append(f"item.{full_id}.name={display}")

    # Amethysed Bottle (brewed), the base of the Stealing bottles.
    bottle_name = AMETHYST_BOTTLE["id"]
    bottle_id = f"{NAMESPACE}:{bottle_name}"
    bottle_key = f"{NAMESPACE}_{bottle_name}"
    custom = ART_DIR / f"{bottle_name}.png"
    (RP_DIR / "textures" / "items" / f"{bottle_name}.png").write_bytes(
        custom.read_bytes() if custom.is_file() else amethyst_bottle_texture())
    texture_data[bottle_key] = {"textures": f"textures/items/{bottle_name}"}
    write_json(BP_DIR / "items" / f"{bottle_name}.json", item_json(bottle_id, bottle_key, None, 16, False))
    write_json(BP_DIR / "recipes" / f"{bottle_name}.json", amethyst_bottle_recipe_json())
    lang_lines.append(f"item.{bottle_id}.name={AMETHYST_BOTTLE['name']}")

    # Stealing bottles: one item per length, all with the same texture.
    stealing_key = f"{NAMESPACE}_stealing"
    custom = ART_DIR / "stealing.png"
    (RP_DIR / "textures" / "items" / "stealing.png").write_bytes(
        custom.read_bytes() if custom.is_file() else stealing_texture())
    texture_data[stealing_key] = {"textures": "textures/items/stealing"}
    for level, minutes in enumerate(STEALING["minutes"], start=1):
        item_name = stealing_id(level)
        full_id = f"{NAMESPACE}:{item_name}"
        write_json(BP_DIR / "items" / f"{item_name}.json", item_json(full_id, stealing_key, "stealing", 16, True))
        write_json(BP_DIR / "recipes" / f"{item_name}.json", stealing_recipe_json(level))
        lang_lines.append(f"item.{full_id}.name={STEALING['name']} ({minutes} min)")

    # Netherite Core and Netherite Mace (the crafted mace is turned into a real vanilla mace by the script).
    for source, texture, stack in ((NETHERITE_CORE, netherite_core_texture(), 64), (NETHERITE_MACE, netherite_mace_texture(), 1)):
        item_name = source["id"]
        full_id = f"{NAMESPACE}:{item_name}"
        texture_key = f"{NAMESPACE}_{item_name}"
        custom = ART_DIR / f"{item_name}.png"
        (RP_DIR / "textures" / "items" / f"{item_name}.png").write_bytes(custom.read_bytes() if custom.is_file() else texture)
        texture_data[texture_key] = {"textures": f"textures/items/{item_name}"}
        write_json(BP_DIR / "items" / f"{item_name}.json", item_json(full_id, texture_key, None, stack, stack == 1))
        recipe = recipe_json(full_id, source["pattern"], source["ingredients"], source["unlock"])
        recipe["minecraft:recipe_shaped"]["priority"] = source["priority"]
        write_json(BP_DIR / "recipes" / f"{item_name}.json", recipe)
        lang_lines.append(f"item.{full_id}.name={source['name']}")

    (RP_DIR / "textures" / "entity").mkdir(parents=True, exist_ok=True)
    (RP_DIR / f"{BUBBLE_TEXTURE}.png").write_bytes(bubble_texture())
    (RP_DIR / "textures" / "particle").mkdir(parents=True, exist_ok=True)
    (RP_DIR / f"{STEALING_PARTICLE_TEXTURE}.png").write_bytes(stealing_particle_texture())
    write_json(RP_DIR / "particles" / "stealing_omen.json", stealing_particle())
    for name, texture, geometry, build_geometry, material in FX_ENTITIES:
        identifier = f"{NAMESPACE}:{name}"
        write_json(BP_DIR / "entities" / f"{name}.json", fx_behavior(identifier))
        write_json(RP_DIR / "entity" / f"{name}.entity.json", fx_client(
            identifier, texture, geometry, material, BUBBLE_ANIMATION if name == "bubble" else None))
        write_json(RP_DIR / "models" / "entity" / f"{name}.geo.json", build_geometry())
    write_json(RP_DIR / "animations" / "bubble.animation.json", bubble_animation())
    write_json(RP_DIR / "ui" / "hud_screen.json", hud_screen())

    write_json(RP_DIR / "textures" / "item_texture.json", {
        "resource_pack_name": "CraftedEffects",
        "texture_name": "atlas.items",
        "texture_data": texture_data,
    })
    texts = RP_DIR / "texts"
    texts.mkdir(parents=True, exist_ok=True)
    lang = "\n".join(lang_lines) + "\n"
    for code in ("de_DE", "en_US"):
        (texts / f"{code}.lang").write_text(lang, encoding="utf-8")
    write_json(texts / "languages.json", ["de_DE", "en_US"])


# ---------------------------------------------------------------- script data

def generate_script_data():
    data = {
        "version": CONFIG_VERSION,
        "namespace": NAMESPACE,
        "effects": {key: name for key, (name, _desc) in EFFECTS.items()},
        "attacks": {key: name for key, (name, _desc) in ATTACKS.items()},
        "boosts": {key: name for key, (name, _desc) in BOOSTS.items()},
        "crosshairTitle": CROSSHAIR_TITLE,
        "relicKeys": [r["key"] for r in RELICS],
        "relics": {
            r["key"]: {
                "name": r["name"],
                "effect": r["effect"],
                "level": 1,
                "maxLevel": r["max_level"],
                "amplifiers": r.get("amplifiers"),
                "attack": r["attack"],
                "cooldown": r["cooldown"],
                "boost": r["boost"]["type"],
                "boostEffect": r["boost"].get("effect"),
                "boostAmplifier": r["boost"].get("amplifier", 0),
                "boostDuration": r["boost"]["duration"],
                "boostCooldown": r["boost"]["cooldown"],
                "effectOn": True,
                "enabled": True,
            }
            for r in RELICS
        },
        "stealing": {f"{NAMESPACE}:{stealing_id(level)}": minutes
                     for level, minutes in enumerate(STEALING["minutes"], start=1)},
        "netheriteMace": {
            "item": f"{NAMESPACE}:{NETHERITE_MACE['id']}",
            "refund": recipe_items(NETHERITE_MACE["pattern"], NETHERITE_MACE["ingredients"]),
        },
        "refund": {r["key"]: recipe_items(r["pattern"], r["ingredients"]) for r in RELICS},
    }
    body = json.dumps(data, indent=2, ensure_ascii=False)
    (BP_DIR / "scripts" / "data.js").write_text(
        "// Generated by scripts/generate_content.py - do not edit by hand.\n"
        f"export const DATA = {body};\n",
        encoding="utf-8",
    )


# ---------------------------------------------------------------- guide

def crafting_grid(pattern, ingredients):
    rows = ["| | Links | Mitte | Rechts |", "|---|---|---|---|"]
    for label, row in zip(("Oben", "Mitte", "Unten"), pattern):
        cells = [ITEM_NAMES.get(ingredients[c], ingredients[c]) if c != " " else "–" for c in row]
        rows.append(f"| **{label}** | " + " | ".join(cells) + " |")
    totals = Counter(recipe_items(pattern, ingredients))
    shopping = ", ".join(f"{count}× {ITEM_NAMES.get(item, item)}" for item, count in totals.items())
    return "\n".join(rows) + f"\n\nZutaten insgesamt: {shopping}"


def generate_guide():
    lines = [
        "# CraftedEffects – Effekte, Diadem, Stealing und Crafting",
        "",
        "> Automatisch erzeugt von `scripts/generate_content.py`. Für Minecraft **Bedrock 26.3** – normale Welten und Realms.",
        "",
        "## So funktionieren Effekte",
        "",
        f"- Jeder der {len(RELICS)} Effekte existiert **nur einmal pro Welt**. Wer einen bereits existierenden Effekt noch einmal craftet, bekommt die Zutaten zurück.",
        "- **Jeder Spieler kann nur einen Effekt haben.** Wer schon einen trägt und einen zweiten craftet, bekommt die Zutaten zurück. "
        "Einen zweiten Effekt **hebst du nicht automatisch auf**: Du musst deinen eigenen erst fallen lassen, bevor du "
        "einen neuen aufnehmen kannst (nimmst du ihn aus einer Truhe, wird er wieder abgelegt).",
        "- Liegt dein Effekt **irgendwo im Inventar, in der Hotbar oder in der Zweithand**, hast du dauerhaft seine Dauerwirkung.",
        "- Ein Effekt startet auf **Level 1**. Mit dem **Diadem** steigt er bis zum Maximallevel. Das Level verstärkt die Dauerwirkung.",
        "",
        "### Steuerung (Effekt in der Hand)",
        "",
        "| Eingabe | Wirkung |",
        "|---|---|",
        "| **Rechtsklick** (am Handy: Tippen) | **Spezialangriff** – erst ab dem **Maximallevel** |",
        "| **Schleichen + kurzer Rechtsklick** | **Boost-Up** – ab Level 1, eigene Abklingzeit |",
        "| **Schleichen + Rechtsklick 5 Sekunden halten** | Dauerwirkung **an/aus** (Boost-Up und Angriff gehen trotzdem) |",
        "",
        "Über der Hotbar stehen die Abklingzeiten von Angriff und Boost getrennt.",
        "",
        "**Chat:** Für alle sichtbar ist nur, wenn ein Effekt **gecraftet**, **zerstört/verloren** oder **wieder craftbar** "
        "wird. Alles andere (z. B. „Spezialangriff ist wieder bereit“, „Boost-Up ist wieder bereit“) sieht nur der "
        "Spieler, den es betrifft.",
        "",
        "### Verlust",
        "",
        "- Effekte **verbrennen nicht und explodieren nicht** (Lava, Feuer, Kaktus, TNT, Blitz). Nur das **Void** zerstört einen Effekt sofort.",
        "- Liegt ein Effekt **5 Minuten außerhalb eines Spieler-Inventars** (auf dem Boden, in Truhen, Endertruhen, Fässern, Shulkerkisten …), verfällt er.",
        "  Ein Effekt im Inventar eines Spielers, der offline ist, verfällt nicht.",
        "- Beim **Tod** behältst du deinen Effekt – außer dich tötet ein Spieler mit dem **Stealing**: dann bekommt er deinen Effekt.",
        "- Hast du das **Drachenei** im Inventar, bekommst du die Dauerwirkung **aller 7 Effekte auf Level 1** "
        "(ohne Spezialangriff und Boost-Up) und hast die ganze Zeit **Stealing**.",
        "- Einen verlorenen Effekt meldet der Chat. Er kann **wieder gecraftet** werden und beginnt dann wieder bei Level 1.",
        "- Tötest du einen anderen Spieler, lässt er seinen **Spielerkopf** fallen (für das Diadem).",
        "- ⚠️ **Bollwerk** und **Kometenhagel** zerstören Blöcke, das Bollwerk sogar **Obsidian und Bedrock (auch den Weltboden)**. Die Kometen hinterlassen fließende Lava.",
        "",
        "## Übersicht",
        "",
        "| Effekt | Dauerwirkung | Max. Level (= Spezialangriff frei) | Spezialangriff | Abklingzeit | Boost-Up | Abklingzeit Boost |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in RELICS:
        effect = EFFECTS[r["effect"]][0]
        max_text = f"{r['max_level']} ({roman(r['max_level'])})"
        if r["effect"] == "health_boost":
            max_text += f" = {hearts(r, r['max_level'])} Herzen"
        lines.append(
            f"| {r['name']} | {effect} | {max_text} | {ATTACKS[r['attack']][0]} | {r['cooldown']} s "
            f"| {boost_text(r)} | {r['boost']['cooldown']} s |"
        )
    lines += ["", "## Effekte im Detail", ""]
    for r in RELICS:
        boost = r["boost"]
        boost_line = f"- **Boost-Up (Schleichen + Rechtsklick):** {boost_text(r)}"
        if boost["type"] != "effect":
            boost_line += f" – {BOOSTS[boost['type']][1]}"
        elif boost["effect"] == "health_boost":
            boost_line += (" – Läuft er ab, bekommst du kurz Regeneration V (7 s), damit du wieder auf deine "
                           f"{hearts(r, r['max_level'])} Herzen (bzw. dein aktuelles Maximum) heilst.")
        lines += [
            f"### {r['name']}",
            "",
            f"- **Dauerwirkung:** {EFFECTS[r['effect']][0]} (Level 1 bis {r['max_level']})"
            + (" – Herzen insgesamt je Level: " + " → ".join(str(hearts(r, lvl)) for lvl in range(1, r["max_level"] + 1))
               if r["effect"] == "health_boost" else ""),
            f"- **Spezialangriff ab Level {r['max_level']}**",
            f"- **Spezialangriff – {ATTACKS[r['attack']][0]}:** {ATTACKS[r['attack']][1]}",
            f"- **Abklingzeit Angriff:** {r['cooldown']} Sekunden",
            boost_line,
            f"- **Abklingzeit Boost-Up:** {boost['cooldown']} Sekunden",
        ]
        if r["key"] == "water":
            lines.append("- **Ausrüstung:** Solange du es irgendwo im Inventar, in der Hotbar oder Zweithand hast, bekommen deine "
                         "Stiefel Tiefenläufer III und dein Helm Wasseraffinität (beides verschwindet wieder, sobald du den "
                         "Effekt nicht mehr hast). Beim Sprint-Schwimmen bist du "
                         "zusätzlich schneller – wie Delfinsgnade.")
        lines += [f"- **Item-ID:** `{NAMESPACE}:{relic_id(r)}`", ""]
        lines += [crafting_grid(r["pattern"], r["ingredients"]), ""]
    lines += [
        "> Health-Boost wirkt nur in 2-Herz-Schritten, deshalb 16 und 26 statt 15 und 25 Herzen.",
        "",
        "## Diadem",
        "",
        "Nimm das Diadem in die Hand und mach einen **Rechtsklick**: Dein Effekt (irgendwo im Inventar, in der Hotbar "
        "oder in der Zweithand) steigt um **1 Level** und das Diadem wird verbraucht. Hast du keinen Effekt oder ist er "
        "schon auf dem Maximallevel, passiert nichts und das Diadem bleibt erhalten. Diademe kann man beliebig oft craften.",
        "",
        f"Item-ID: `{NAMESPACE}:diadem`",
        "",
        crafting_grid(DIADEM["pattern"], DIADEM["ingredients"]),
        "",
        "> Spielerköpfe bekommst du, indem du andere Spieler besiegst.",
        "",
        "## Stealing",
        "",
        "Eine Flasche zum **Trinken**. Danach hast du eine Zeit lang Stealing: Tötest du in dieser Zeit einen Spieler, "
        "der einen Effekt trägt, wandert sein Effekt **direkt in dein Inventar** (hast du schon einen, wird getauscht) "
        "und das Stealing ist verbraucht. Stirbst du selbst, ist das Stealing weg. Mit dem **Drachenei** im Inventar "
        "hast du dauerhaft Stealing (es wird beim Kill nicht verbraucht).",
        "",
        "**1. Brauen (Braustand):** Unten eine **Wasserflasche**, oben eine **Amethystscherbe** als Zutat (Lohenstaub "
        f"als Brennstoff) → **{AMETHYST_BOTTLE['name']}**.",
        "",
        f"**2. Craften (Werkbank, Anordnung egal):** {AMETHYST_BOTTLE['name']} + Spinnenaugen → Stealing. "
        "Je mehr Spinnenaugen, desto länger hält das Stealing:",
        "",
        "| Spinnenaugen | Dauer |",
        "|---|---|",
    ] + [f"| {eyes} | {minutes} min |" for eyes, minutes in zip(STEALING["spider_eyes"], STEALING["minutes"])] + [
        "",
        f"Item-IDs: `{NAMESPACE}:{AMETHYST_BOTTLE['id']}`, "
        + ", ".join(f"`{NAMESPACE}:{stealing_id(level)}`" for level in range(1, len(STEALING["minutes"]) + 1)),
        "",
        "## Kampfmodus",
        "",
        "Schlägst du einen anderen Spieler (oder er dich), seid ihr beide **1 Minute im Kampfmodus**. Jeder weitere "
        "Treffer startet die Minute neu. Im Kampfmodus kannst du **keine Elytra** benutzen (sie wandert ins "
        "Inventar), **keine Endkristalle** und **keine Seelenanker** benutzen oder platzieren. "
        "**Loggst du im Kampfmodus aus, stirbst du, sobald du wieder joinst.**",
        "",
        "## Feueraspekt",
        "",
        "Feueraspekt gibt es **nur auf Netherite-Schwertern**. Auf jedem anderen Item wird die Verzauberung entfernt, "
        "sobald es in deinem Inventar landet (Verzauberungsbücher behalten sie).",
        "",
        "## Lunge",
        "",
        "Lunge gibt es **nur auf Netherite-Speeren**. Von allen anderen Speeren wird sie im Inventar entfernt "
        "(Verzauberungsbücher behalten sie).",
        "",
        "## Netherite Mace",
        "",
        "Die Netherite Mace gibt es **nur 1-mal pro Welt**. Sie hat immer **Dichte V** und **Windstoß III**. Craftest du "
        "eine zweite, bekommst du die Zutaten zurück. Wird sie zerstört (Void, Lava, zerbrochen, 5 Minuten am Boden), "
        "kann sie neu gecraftet werden. **Alle anderen Maces sind nicht verzauberbar**: Verzauberungen werden im "
        "Inventar entfernt.",
        "",
        "**1. Netherite Core** (genau diese Anordnung – in jeder anderen wird daraus ein normaler Netheritbarren)",
        "",
        crafting_grid(NETHERITE_CORE["pattern"], NETHERITE_CORE["ingredients"]),
        "",
        "**2. Netherite Mace:** Netherite Core oben, Lohenrute direkt darunter.",
        "",
        f"Item-IDs: `{NAMESPACE}:{NETHERITE_CORE['id']}`, `{NAMESPACE}:{NETHERITE_MACE['id']}`",
        "",
    ]
    lines += [
        "",
        "## Admin-Befehle",
        "",
        "Nur Operatoren (auf Realms: Spieler mit Operator-Rechten) können diese Befehle nutzen. Cheats müssen **nicht** aktiviert sein. "
        f"Effekt-Namen in Befehlen: `{'`, `'.join(r['key'] for r in RELICS)}`.",
        "",
        "| Befehl | Wirkung |",
        "|---|---|",
        "| `/ce:list` | Zeigt alle Effekte mit Einstellungen, Level, Boost, An/Aus und ob sie gerade existieren. |",
        "| `/ce:level <effekt> <level>` | Setzt das Level, z. B. `/ce:level speed 3`. |",
        "| `/ce:effect <effekt> <wirkung> <level>` | Ändert die Dauerwirkung, z. B. `/ce:effect speed night_vision 1`. |",
        "| `/ce:attack <effekt> <angriff> [abklingzeit]` | Ändert den Spezialangriff, z. B. `/ce:attack speed automace 20`. |",
        "| `/ce:boost <effekt> <dauer> <abklingzeit>` | Ändert Dauer und Abklingzeit des Boost-Ups (Sekunden), z. B. `/ce:boost speed 30 120`. |",
        "| `/ce:toggle <effekt> <true\\|false>` | Schaltet die Dauerwirkung eines Effekts an oder aus (wie 5 s Halten). |",
        "| `/ce:name <effekt> <name>` | Benennt einen Effekt um, z. B. `/ce:name speed \"Sturmeffect\"`. |",
        "| `/ce:enable <effekt> <true\\|false>` | Schaltet einen Effekt ganz an oder aus (aus = nicht craftbar, keine Wirkung). |",
        "| `/ce:free <effekt>` | Gibt einen Effekt frei, damit er neu gecraftet werden kann. Die alte Kopie wird ungültig. |",
        "| `/ce:freemace` | Gibt die Netherite Mace frei, damit sie neu gecraftet werden kann. Die alte wird ungültig. |",
        "| `/ce:give <effekt> [spieler]` | Gibt einen Effekt direkt (nur wenn er gerade frei ist). |",
        "| `/ce:stealing [spieler]` | Gibt eine Stealing-Flasche (die längste). |",
        "| `/ce:pvp <true\\|false>` | Schaltet Schaden der Effekt-Angriffe gegen Spieler an oder aus. |",
        "| `/ce:reset` | Stellt alle Einstellungen auf die Standardbelegung zurück. |",
        "",
        "### Wirkungen für `/ce:effect`",
        "",
        "| Befehlswert | Wirkung | Beschreibung |",
        "|---|---|---|",
    ]
    lines += [f"| `{key}` | {name} | {desc} |" for key, (name, desc) in EFFECTS.items()]
    lines += ["", "### Angriffe für `/ce:attack`", "", "| Befehlswert | Angriff | Wirkung |", "|---|---|---|"]
    lines += [f"| `{key}` | {name} | {desc} |" for key, (name, desc) in ATTACKS.items()]
    lines.append("")
    (ROOT / "EFFEKTE.md").write_text("\n".join(lines), encoding="utf-8")


def main():
    generate_packs()
    generate_script_data()
    generate_guide()
    print(f"Generated {len(RELICS)} relics + diadem + stealing, {len(EFFECTS) - 1} effects, {len(ATTACKS) - 1} attacks")


if __name__ == "__main__":
    main()
