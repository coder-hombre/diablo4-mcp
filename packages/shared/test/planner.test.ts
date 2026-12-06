import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeGaps, buildFarmingPlan, DataStore } from "@d4-mcp/shared";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const seedDataDir = path.join(rootDir, "data");

const tempDirs: string[] = [];

async function makeFixtureStore(): Promise<DataStore> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "d4-mcp-planner-"));
  tempDirs.push(dir);
  await fs.cp(seedDataDir, dir, { recursive: true });
  await fs.copyFile(path.join(dir, "character.example.json"), path.join(dir, "character.json"));
  await fs.copyFile(
    path.join(dir, "build-target.example.json"),
    path.join(dir, "build-target.json")
  );
  return new DataStore(dir);
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Gap analysis & farming planner", () => {
  it("detects missing target Uniques/Mythics, IP deficits, seasonal gaps, and skips locked slots", async () => {
    const store = await makeFixtureStore();
    const [character, buildTarget] = await Promise.all([
      store.readCharacter(),
      store.readBuildTarget(),
    ]);

    const gaps = analyzeGaps(character, buildTarget);

    // Locked slots (chest, boots) must not appear in gearGaps
    expect(gaps.lockedSlots).toEqual(expect.arrayContaining(["chest", "boots"]));
    expect(gaps.gearGaps.some((g) => g.slot === "chest")).toBe(false);
    expect(gaps.gearGaps.some((g) => g.slot === "boots")).toBe(false);

    // Top gear gaps should surface missing Fractured Winterglass (amulet) and Harlequin Crest (helm)
    const topSlots = gaps.gearGaps.slice(0, 3).map((g) => g.slot);
    expect(topSlots).toEqual(expect.arrayContaining(["amulet", "helm"]));
    expect(gaps.summary.missingKeyUniquesOrMythics).toBeGreaterThanOrEqual(3);

    // Seasonal gaps should detect incomplete Tal Rasha's Threefold Way set & Talisman capacity
    expect(gaps.seasonalGaps.length).toBeGreaterThanOrEqual(2);
    expect(gaps.seasonalGaps[0]?.setTag).toBe("Tal Rasha's Threefold Way");

    // Stat gaps should detect armor < 1000 and poison/shadow res < 70
    expect(gaps.statGaps.map((s) => s.stat)).toEqual(
      expect.arrayContaining(["armor", "resistance:poison", "resistance:shadow"])
    );
  });

  it("ranks bossing, key spending, and Torment tiers accurately across focus modes", async () => {
    const store = await makeFixtureStore();
    const [character, buildTarget, farms, changelog] = await Promise.all([
      store.readCharacter(),
      store.readBuildTarget(),
      store.readSeasonFarms(),
      store.readChangelog(),
    ]);

    const allPlan = buildFarmingPlan(character, buildTarget, farms, changelog, {
      focus: "all",
    });

    expect(allPlan.season.seasonId).toBe("season-16");
    expect(allPlan.tormentRecommendation.generalFarmingTier).toBe(3);
    expect(allPlan.tormentRecommendation.bossingTier).toBe(2);
    expect(allPlan.tormentRecommendation.guidance).toContain("Torment 2");

    // Boss loot picks should include Belial and Lord Zir for Fractured Winterglass / Harlequin Crest
    const bossNames = allPlan.bossLootPicks.map((b) => b.bossName);
    expect(bossNames.some((n) => n.includes("Belial"))).toBe(true);
    expect(bossNames.some((n) => n.includes("Lord Zir"))).toBe(true);

    // Key spending order should list affordable runs from inventory
    expect(allPlan.keySpendingOrder.length).toBeGreaterThanOrEqual(4);
    expect(
      allPlan.keySpendingOrder.some(
        (k) => k.keyType === "superiorLairKeys" && k.affordableRuns === 3
      )
    ).toBe(true);
    expect(
      allPlan.keySpendingOrder.some(
        (k) => k.keyType === "charmTributes" && k.affordableRuns === 7
      )
    ).toBe(true);

    // Seasonal focus should elevate seasonal activities (Kurast Undercity / Twin Reapers) to top rank
    const seasonalPlan = buildFarmingPlan(character, buildTarget, farms, changelog, {
      focus: "seasonal",
    });
    expect(seasonalPlan.rankedPlan[0]?.category).toBe("seasonal");

    // Bossing focus should place a boss encounter at rank 1
    const bossPlan = buildFarmingPlan(character, buildTarget, farms, changelog, {
      focus: "bossing",
    });
    expect(bossPlan.rankedPlan[0]?.category).toBe("bossing");

    // Time budget constrains total plan length
    const shortPlan = buildFarmingPlan(character, buildTarget, farms, changelog, {
      focus: "all",
      timeBudgetMinutes: 15,
    });
    expect(shortPlan.rankedPlan.length).toBeGreaterThanOrEqual(1);
    expect(shortPlan.rankedPlan.length).toBeLessThanOrEqual(3);
  });
});
