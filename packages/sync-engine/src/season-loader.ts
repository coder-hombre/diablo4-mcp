import fs from "node:fs/promises";
import path from "node:path";
import {
  BossLootTable,
  CraftingRecipe,
  DataStore,
  FarmActivity,
  GearSlot,
  SeasonFarms,
  SeasonFarmsSchema,
  SeasonalPassive,
  STANDARD_GEAR_SLOTS,
  TargetedSlotFarm,
} from "@d4-mcp/shared";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "entry";
}

function splitList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseKeyValueMeta(segment: string): Record<string, string> {
  const meta: Record<string, string> = {};
  for (const part of segment.split("|")) {
    const idx = part.indexOf(":");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key && val) meta[key] = val;
  }
  return meta;
}

/**
 * Parses a structured Markdown season farming guide into a validated SeasonFarms object.
 * Expected top-level sections:
 * - `# Season Name`
 * - `## Activities`
 * - `## Boss Loot Tables`
 * - `## Targeted Slot Farms`
 * - `## Crafting Recipes`
 * - `## Seasonal Passives`
 */
export function parseSeasonMarkdown(seasonId: string, markdown: string): SeasonFarms {
  const lines = markdown.split(/\r?\n/);
  let seasonName = seasonId;
  let currentSection = "";

  const activities: FarmActivity[] = [];
  const bossLootTables: BossLootTable[] = [];
  const targetedSlotFarms: TargetedSlotFarm[] = [];
  const craftingRecipes: CraftingRecipe[] = [];
  const seasonalPassives: SeasonalPassive[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("# ") && seasonName === seasonId) {
      seasonName = line.slice(2).trim();
      continue;
    }

    if (line.startsWith("## ")) {
      currentSection = line.slice(3).trim().toLowerCase();
      continue;
    }

    if (!line.startsWith("- ")) continue;
    const content = line.slice(2).trim();
    const firstPipe = content.indexOf("|");
    const primaryLabel = (firstPipe >= 0 ? content.slice(0, firstPipe) : content)
      .replace(/^\*\*|\*\*$/g, "")
      .trim();
    const meta = firstPipe >= 0 ? parseKeyValueMeta(content.slice(firstPipe + 1)) : {};

    if (currentSection.includes("activit")) {
      const keyCost: Record<string, number> = {};
      if (meta.key && meta.cost) {
        const parsedCost = Number.parseInt(meta.cost, 10);
        if (!Number.isNaN(parsedCost)) keyCost[meta.key] = parsedCost;
      }
      const speedRaw = meta.speed?.toLowerCase();
      const clearSpeed =
        speedRaw === "fast" || speedRaw === "medium" || speedRaw === "slow"
          ? speedRaw
          : "medium";
      const category = meta.category ?? "endgame";
      activities.push({
        id: slugify(primaryLabel),
        name: primaryLabel,
        category,
        clearSpeed,
        minTormentTier: Number.parseInt(meta.torment ?? "1", 10) || 1,
        recommendedTormentRule:
          category === "bossing" ? "use_boss_comfort_tier" : "use_general_torment_tier",
        keyCost: Object.keys(keyCost).length > 0 ? keyCost : undefined,
        reliableDrops: splitList(meta.reliable ?? meta.drops),
        rngDrops: splitList(meta.rng),
        tags: splitList(meta.tags ?? category),
        notes: meta.notes,
      });
    } else if (currentSection.includes("boss")) {
      bossLootTables.push({
        bossName: primaryLabel,
        tier: meta.tier ?? "Lair Boss",
        location: meta.location ?? "Sanctuary",
        keyType: meta.key ?? "bossKeys",
        keyCost: Number.parseInt(meta.cost ?? "1", 10) || 1,
        targetUniques: splitList(meta.uniques ?? meta.drops),
        bonusDrops: splitList(meta.bonus),
      });
    } else if (currentSection.includes("slot")) {
      const slotCandidate = primaryLabel.toLowerCase() as GearSlot;
      if ((STANDARD_GEAR_SLOTS as readonly string[]).includes(slotCandidate)) {
        targetedSlotFarms.push({
          slot: slotCandidate,
          methods: splitList(meta.methods ?? meta.sources),
          recommendedCurrency: meta.currency,
        });
      }
    } else if (currentSection.includes("recipe") || currentSection.includes("craft")) {
      craftingRecipes.push({
        id: slugify(primaryLabel),
        name: primaryLabel,
        station: meta.station ?? "Crafting Station",
        inputs: splitList(meta.inputs),
        output: meta.output ?? primaryLabel,
        tags: splitList(meta.tags),
      });
    } else if (currentSection.includes("passive") || currentSection.includes("boon") || currentSection.includes("tactic")) {
      seasonalPassives.push({
        id: slugify(primaryLabel),
        group: meta.group ?? "Seasonal Passives",
        name: primaryLabel,
        effect: meta.effect ?? primaryLabel,
        recommendedFor: splitList(meta.for ?? meta.tags),
      });
    }
  }

  return SeasonFarmsSchema.parse({
    seasonId,
    seasonName,
    schemaVersion: 1,
    activities,
    bossLootTables,
    targetedSlotFarms,
    craftingRecipes,
    seasonalPassives,
  });
}

export async function importSeasonFarmsFromFile(
  store: DataStore,
  seasonId: string,
  sourceFilePath: string,
  options?: { activate?: boolean }
): Promise<{ seasonId: string; farms: SeasonFarms; activated: boolean }> {
  const resolved = path.resolve(sourceFilePath);
  const raw = await fs.readFile(resolved, "utf8");
  const ext = path.extname(resolved).toLowerCase();

  let parsed: SeasonFarms;
  if (ext === ".json") {
    parsed = SeasonFarmsSchema.parse({
      ...(JSON.parse(raw) as Record<string, unknown>),
      seasonId,
    });
  } else {
    parsed = parseSeasonMarkdown(seasonId, raw);
  }

  const saved = await store.writeSeasonFarms(seasonId, parsed);
  let activated = false;
  if (options?.activate) {
    await store.setActiveSeason(seasonId);
    activated = true;
  }
  return { seasonId, farms: saved, activated };
}

export async function loadActiveSeasonMeta(store: DataStore): Promise<{
  activeSeason: string;
  farms: SeasonFarms;
}> {
  const active = await store.readActiveSeason();
  const farms = await store.readSeasonFarms(active.activeSeason);
  return {
    activeSeason: active.activeSeason,
    farms,
  };
}
