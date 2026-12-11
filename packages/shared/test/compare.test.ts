import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BuildTarget, BuildTargetSchema, compareGearItems, GearItem } from "@d4-mcp/shared";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const exampleBuildPath = path.join(rootDir, "data", "build-target.example.json");

async function loadExampleBuild(): Promise<BuildTarget> {
  const raw = await fs.readFile(exampleBuildPath, "utf8");
  return BuildTargetSchema.parse(JSON.parse(raw));
}

describe("Build-aware gear comparison engine", () => {
  it("rates a target Unique drop as an upgrade over a Legendary even at lower Masterwork level", async () => {
    const buildTarget = await loadExampleBuild();

    const equipped: GearItem = {
      name: "Arcane Pendant of Precision",
      rarity: "Legendary",
      itemPower: 750,
      maxItemPowerForTier: 800,
      greaterAffixes: [],
      affixes: ["+8.5% Cooldown Reduction", "+6.5% Critical Strike Chance"],
      aspect: "Splintering Energy Aspect",
      masterworkLevel: 8,
      seasonalModifiers: {},
      lockedForNow: false,
    };

    const candidate: GearItem = {
      name: "Fractured Winterglass",
      rarity: "Unique",
      itemPower: 800,
      maxItemPowerForTier: 800,
      greaterAffixes: ["+4 to Conjuration Mastery"],
      affixes: ["+4 to Conjuration Mastery", "+10.5% Cooldown Reduction"],
      masterworkLevel: 0,
      seasonalModifiers: {},
      lockedForNow: false,
    };

    const result = compareGearItems("amulet", equipped, candidate, buildTarget);
    expect(result.verdict).toBe("upgrade");
    expect(result.itemPowerDelta).toBe(50);
    expect(result.affixDiff.gainedRequired).toContain("Conjuration Mastery");
    expect(result.affixDiff.gainedPreferredGA).toContain("Conjuration Mastery");
    expect(result.upgradeActionsNeeded.some((a) => a.includes("Masterwork"))).toBe(true);
  });

  it("recommends keeping equipped when candidate loses target Unique/Mythic and key affixes", async () => {
    const buildTarget = await loadExampleBuild();

    const equipped: GearItem = {
      name: "Harlequin Crest",
      rarity: "Mythic",
      itemPower: 800,
      maxItemPowerForTier: 800,
      greaterAffixes: ["+20% Cooldown Reduction"],
      affixes: ["+20% Cooldown Reduction", "+1500 Maximum Life", "+4 to All Skills"],
      masterworkLevel: 12,
      seasonalModifiers: {},
      lockedForNow: false,
    };

    const candidate: GearItem = {
      name: "Random Ancestral Helm",
      rarity: "Legendary",
      itemPower: 800,
      maxItemPowerForTier: 800,
      greaterAffixes: [],
      affixes: ["+100 Intelligence", "+800 Armor"],
      masterworkLevel: 0,
      seasonalModifiers: {},
      lockedForNow: false,
    };

    const result = compareGearItems("helm", equipped, candidate, buildTarget);
    expect(result.verdict).toBe("keep_equipped");
    expect(result.potentialScoreDelta).toBeLessThan(0);
    expect(result.affixDiff.lostRequired).toEqual(
      expect.arrayContaining(["Cooldown Reduction", "Maximum Life"])
    );
  });

  it("accounts for Occultist Aspect imprinting when evaluating a higher-IP Legendary candidate", async () => {
    const buildTarget = await loadExampleBuild();

    const equipped: GearItem = {
      name: "Old Gloves",
      rarity: "Legendary",
      itemPower: 750,
      maxItemPowerForTier: 800,
      greaterAffixes: [],
      affixes: ["+90 Intelligence", "+7% Critical Strike Chance"],
      aspect: "Aspect of Shredding Blades",
      masterworkLevel: 4,
      seasonalModifiers: {},
      lockedForNow: false,
    };

    const candidate: GearItem = {
      name: "New Ancestral Gloves",
      rarity: "Legendary",
      itemPower: 800,
      maxItemPowerForTier: 800,
      greaterAffixes: ["+13.5% Attack Speed"],
      affixes: [
        "+13.5% Attack Speed",
        "+9.5% Critical Strike Chance",
        "+55% Critical Strike Damage",
      ],
      aspect: "Unrelated Aspect",
      masterworkLevel: 0,
      seasonalModifiers: {},
      lockedForNow: false,
    };

    const result = compareGearItems("gloves", equipped, candidate, buildTarget);
    expect(result.verdict).toBe("upgrade");
    expect(result.upgradeActionsNeeded.some((a) => a.includes("Imprint"))).toBe(true);
  });
});
