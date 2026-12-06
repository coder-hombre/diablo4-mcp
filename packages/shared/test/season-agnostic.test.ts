import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildFarmingPlan,
  DataStore,
  searchFarmReference,
  SeasonFarms,
} from "@d4-mcp/shared";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const seedDataDir = path.join(rootDir, "data");

const tempDirs: string[] = [];

async function makeTempDataDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "d4-mcp-s17-"));
  tempDirs.push(dir);
  await fs.cp(seedDataDir, dir, { recursive: true });
  await fs.copyFile(path.join(dir, "character.example.json"), path.join(dir, "character.json"));
  await fs.copyFile(
    path.join(dir, "build-target.example.json"),
    path.join(dir, "build-target.json")
  );
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("Season-agnosticism (Season 17+ zero-code rollover)", () => {
  it("rolls cleanly to a brand-new Season 17 fixture with completely different mechanics", async () => {
    const tmpDir = await makeTempDataDir();
    const store = new DataStore(tmpDir);

    const season17Farms: SeasonFarms = {
      seasonId: "season-17",
      seasonName: "Season of the Astral Rift",
      schemaVersion: 1,
      maxItemPowerByTorment: { "1": 800, "2": 800, "3": 850, "4": 850 },
      activities: [
        {
          id: "astral-rift-delve",
          name: "Astral Rift Delve",
          category: "seasonal",
          clearSpeed: "fast",
          minTormentTier: 1,
          recommendedTormentRule: "use_general_torment_tier",
          keyCost: { riftShards: 3 },
          reliableDrops: ["Astral Relics", "Starlight Dust"],
          rngDrops: ["Tier 4 Eclipse Relics"],
          tags: ["seasonal", "relics", "keys"],
          notes: "Primary Season 17 seasonal socket loop.",
        },
      ],
      bossLootTables: [
        {
          bossName: "Astral Archon",
          tier: "Pinnacle",
          location: "Shattered Observatory",
          keyType: "voidSigils",
          keyCost: 2,
          targetUniques: ["Fractured Winterglass", "Harlequin Crest"],
          bonusDrops: ["Astral Relics (Tier 4)"],
        },
      ],
      targetedSlotFarms: [
        {
          slot: "amulet",
          methods: ["Astral Archon Pinnacle", "Rift Forge Amulet Focusing"],
          recommendedCurrency: "voidSigils",
        },
      ],
      craftingRecipes: [
        {
          id: "rift-forge-relic",
          name: "Rift Forge: Eclipse Relic Attunement",
          station: "Rift Forge",
          inputs: ["3x Astral Relics", "20x Starlight Dust"],
          output: "1x Tier 3+ Eclipse Matrix Relic",
          tags: ["seasonal", "relics"],
        },
      ],
      seasonalPassives: [
        {
          id: "constellation-sigil-hunter",
          group: "Astral Constellations",
          name: "Constellation of the Eclipse",
          effect: "+35% Void Sigil and Astral Relic drops in Astral Rift Delves.",
          recommendedFor: ["seasonal", "bossing"],
        },
      ],
    };

    await store.writeSeasonFarms("season-17", season17Farms);
    await store.setActiveSeason("season-17");

    // Update character & build target to use Season 17's generic seasonalLoadout + inventory
    await store.patchCharacter({
      meta: { activeSeason: "season-17", tormentTier: 4, comfortableBossTormentTier: 3 },
      seasonalLoadout: {
        systemName: "Astral Relics",
        containers: [
          { id: "matrix-core", name: "Rift Matrix", type: "Matrix", capacity: 3, tags: ["Season 17"] },
        ],
        slottedItems: [
          {
            id: "relic-1",
            containerId: "matrix-core",
            name: "Eclipse Conduit",
            rarity: "Seasonal",
            tier: 2,
            setTag: "Eclipse Resonance",
            affixes: ["+18% Astral Damage"],
            modifiers: {},
            lockedForNow: false,
          },
        ],
      },
      inventory: {
        riftShards: 15,
        voidSigils: 6,
      },
    });

    await store.patchBuildTarget({
      seasonalGoals: [
        {
          id: "goal-eclipse-matrix",
          description: "Slot 3 Tier 3+ Eclipse Resonance Astral Relics",
          setTag: "Eclipse Resonance",
          requiredCount: 3,
          minTier: 3,
          priority: 1,
        },
      ],
    });

    const [character, buildTarget, farms, changelog] = await Promise.all([
      store.readCharacter(),
      store.readBuildTarget(),
      store.readSeasonFarms(),
      store.readChangelog(),
    ]);

    expect(farms.seasonId).toBe("season-17");
    expect(farms.seasonName).toBe("Season of the Astral Rift");

    const ref = searchFarmReference(farms, "Astral Archon");
    expect(ref.bossLootTables).toHaveLength(1);
    expect(ref.bossLootTables[0]?.keyType).toBe("voidSigils");

    const plan = buildFarmingPlan(character, buildTarget, farms, changelog, {
      focus: "all",
    });

    expect(plan.season.seasonId).toBe("season-17");
    expect(plan.bossLootPicks[0]?.bossName).toBe("Astral Archon");
    expect(plan.bossLootPicks[0]?.affordableRuns).toBe(3);
    expect(
      plan.keySpendingOrder.some(
        (k) => k.keyType === "riftShards" && k.affordableRuns === 5
      )
    ).toBe(true);
    expect(plan.rankedPlan.some((step) => step.title.includes("Astral Rift Delve"))).toBe(true);
    expect(plan.recommendedPassives[0]?.group).toBe("Astral Constellations");
  });
});
