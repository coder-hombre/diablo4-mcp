import {
  Changelog,
  ChangelogEntry,
  ChangelogSourceType,
  SeasonFarms,
} from "./schemas/index.js";

export interface FarmReferenceResult {
  seasonId: string;
  seasonName: string;
  query: string;
  activities: SeasonFarms["activities"];
  bossLootTables: SeasonFarms["bossLootTables"];
  targetedSlotFarms: SeasonFarms["targetedSlotFarms"];
  craftingRecipes: SeasonFarms["craftingRecipes"];
  seasonalPassives: SeasonFarms["seasonalPassives"];
  totalMatches: number;
}

function matchesQuery(fields: Array<string | undefined>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = fields.filter(Boolean).join(" ").toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function searchFarmReference(
  farms: SeasonFarms,
  query: string,
  section?: "all" | "activities" | "bosses" | "slots" | "recipes" | "passives"
): FarmReferenceResult {
  const targetSection = section ?? "all";

  const activities =
    targetSection === "all" || targetSection === "activities"
      ? farms.activities.filter((a) =>
          matchesQuery(
            [
              a.id,
              a.name,
              a.category,
              a.notes,
              ...a.reliableDrops,
              ...a.rngDrops,
              ...a.tags,
              ...Object.keys(a.keyCost ?? {}),
            ],
            query
          )
        )
      : [];

  const bossLootTables =
    targetSection === "all" || targetSection === "bosses"
      ? farms.bossLootTables.filter((b) =>
          matchesQuery(
            [
              b.bossName,
              b.tier,
              b.location,
              b.keyType,
              ...b.targetUniques,
              ...b.bonusDrops,
            ],
            query
          )
        )
      : [];

  const targetedSlotFarms =
    targetSection === "all" || targetSection === "slots"
      ? farms.targetedSlotFarms.filter((s) =>
          matchesQuery([s.slot, s.recommendedCurrency, ...s.methods], query)
        )
      : [];

  const craftingRecipes =
    targetSection === "all" || targetSection === "recipes"
      ? farms.craftingRecipes.filter((r) =>
          matchesQuery([r.id, r.name, r.station, r.output, ...r.inputs, ...r.tags], query)
        )
      : [];

  const seasonalPassives =
    targetSection === "all" || targetSection === "passives"
      ? farms.seasonalPassives.filter((p) =>
          matchesQuery([p.id, p.group, p.name, p.effect, ...p.recommendedFor], query)
        )
      : [];

  return {
    seasonId: farms.seasonId,
    seasonName: farms.seasonName,
    query,
    activities,
    bossLootTables,
    targetedSlotFarms,
    craftingRecipes,
    seasonalPassives,
    totalMatches:
      activities.length +
      bossLootTables.length +
      targetedSlotFarms.length +
      craftingRecipes.length +
      seasonalPassives.length,
  };
}

export function comparePatchVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split(".")
      .map((part) => {
        const num = Number.parseInt(part.replace(/[^0-9]/g, ""), 10);
        return Number.isNaN(num) ? 0 : num;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

export function searchChangelog(
  changelog: Changelog,
  filters?: {
    sincePatch?: string;
    className?: string;
    keyword?: string;
    sourceType?: "all" | ChangelogSourceType;
    limit?: number;
  }
): {
  activeVersion: string;
  buildId?: string;
  lastSyncedAt: string;
  totalEntries: number;
  countsBySourceType: {
    official_patch_notes: number;
    datamined: number;
    community_undocumented: number;
  };
  grouped: {
    officialPatchNotes: ChangelogEntry[];
    datamined: ChangelogEntry[];
    communityUndocumented: ChangelogEntry[];
  };
  entries: ChangelogEntry[];
} {
  const sincePatch = filters?.sincePatch?.trim();
  const className = filters?.className?.trim().toLowerCase();
  const keyword = filters?.keyword?.trim().toLowerCase();
  const sourceType = filters?.sourceType ?? "all";
  const limit = filters?.limit ?? 25;

  const filtered = changelog.entries.filter((entry) => {
    if (sourceType !== "all" && entry.sourceType !== sourceType) {
      return false;
    }
    if (sincePatch && comparePatchVersions(entry.patch, sincePatch) < 0) {
      return false;
    }
    if (className) {
      const hasClass = entry.classes.some((c) => {
        const norm = c.toLowerCase();
        return norm === className || norm === "all";
      });
      if (!hasClass) return false;
    }
    if (keyword) {
      const haystack = [
        entry.patch,
        entry.category,
        entry.title,
        entry.summary,
        entry.sourceType,
        entry.sourceName ?? "",
        ...entry.keywords,
        ...entry.classes,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });

  const sliced = filtered.slice(0, limit);
  const officialPatchNotes = sliced.filter(
    (e) => e.sourceType === "official_patch_notes"
  );
  const datamined = sliced.filter((e) => e.sourceType === "datamined");
  const communityUndocumented = sliced.filter(
    (e) => e.sourceType === "community_undocumented"
  );

  return {
    activeVersion: changelog.activeVersion,
    buildId: changelog.buildId,
    lastSyncedAt: changelog.lastSyncedAt,
    totalEntries: filtered.length,
    countsBySourceType: {
      official_patch_notes: filtered.filter(
        (e) => e.sourceType === "official_patch_notes"
      ).length,
      datamined: filtered.filter((e) => e.sourceType === "datamined").length,
      community_undocumented: filtered.filter(
        (e) => e.sourceType === "community_undocumented"
      ).length,
    },
    grouped: {
      officialPatchNotes,
      datamined,
      communityUndocumented,
    },
    entries: sliced,
  };
}
