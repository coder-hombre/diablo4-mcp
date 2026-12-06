import {
  Changelog,
  ChangelogEntry,
  ChangelogVerificationStatus,
  comparePatchVersions,
  DataStore,
} from "@d4-mcp/shared";
import {
  BLIZZARD_D4_FEED_URL,
  D4GUIDES_PATCH_NOTES_URL,
  detectClasses,
  extractKeywords,
  FetchLike,
  syncBlizzardPatchNotes,
} from "./blizzard-feed.js";
import { D4DATA_GITHUB_REPO, syncD4DataMetadata } from "./d4data-sync.js";
import { syncCommunityUndocumentedChanges } from "./community-sync.js";

export interface UndocumentedChangeInput {
  title: string;
  summary: string;
  category?: string;
  classes?: string[];
  patch?: string;
  verificationStatus?: ChangelogVerificationStatus;
  sourceName?: string;
  sourceUrl?: string;
}

export interface SyncRunOptions {
  fetchImpl?: FetchLike;
  githubToken?: string;
  includeSecondary?: boolean;
  skipPatchNotes?: boolean;
  skipD4Data?: boolean;
  skipCommunity?: boolean;
  switchToSeason?: string;
  recordUndocumentedChange?: UndocumentedChangeInput;
}

export interface SyncRunReport {
  activeSeason: string;
  switchedSeason: boolean;
  previousVersion: string;
  activeVersion: string;
  previousBuildId?: string;
  buildId?: string;
  addedEntries: number;
  totalEntries: number;
  countsBySourceType: {
    official_patch_notes: number;
    datamined: number;
    community_undocumented: number;
  };
  changedD4DataFiles: string[];
  sourcesUsed: string[];
  warnings: string[];
  syncedAt: string;
}

function dedupeKey(entry: ChangelogEntry): string {
  return `${entry.sourceType}::${entry.patch.toLowerCase()}::${entry.title
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()}`;
}

export async function runSeasonDataSync(
  store: DataStore,
  options?: SyncRunOptions
): Promise<SyncRunReport> {
  let switchedSeason = false;
  let activeSeasonConfig = await store.readActiveSeason();

  if (options?.switchToSeason && options.switchToSeason !== activeSeasonConfig.activeSeason) {
    activeSeasonConfig = await store.setActiveSeason(options.switchToSeason);
    switchedSeason = true;
  }

  let existing: Changelog;
  try {
    existing = await store.readChangelog();
  } catch {
    existing = {
      activeVersion: "unknown",
      lastSyncedAt: new Date(0).toISOString(),
      sources: [],
      entries: [],
    };
  }

  const warnings: string[] = [];
  const sourcesUsed = new Set<string>(existing.sources);
  const incomingEntries: ChangelogEntry[] = [];
  let nextVersion = existing.activeVersion;
  let nextBuildId = existing.buildId;
  let changedD4DataFiles: string[] = [];

  if (!options?.skipPatchNotes) {
    const patchResult = await syncBlizzardPatchNotes({
      fetchImpl: options?.fetchImpl,
      includeSecondary: options?.includeSecondary ?? true,
    });
    warnings.push(...patchResult.warnings);
    for (const s of patchResult.sourcesUsed) sourcesUsed.add(s);
    incomingEntries.push(...patchResult.entries);
    if (
      patchResult.latestVersion &&
      (nextVersion === "unknown" ||
        comparePatchVersions(patchResult.latestVersion, nextVersion) >= 0)
    ) {
      nextVersion = patchResult.latestVersion;
    }
  }

  if (!options?.skipD4Data) {
    const d4Result = await syncD4DataMetadata({
      fetchImpl: options?.fetchImpl,
      githubToken: options?.githubToken,
    });
    warnings.push(...d4Result.warnings);
    if (d4Result.buildId) {
      nextBuildId = d4Result.buildId;
      sourcesUsed.add(`https://github.com/${D4DATA_GITHUB_REPO}`);
    }
    if (
      d4Result.detectedVersion &&
      (nextVersion === "unknown" ||
        comparePatchVersions(d4Result.detectedVersion, nextVersion) > 0)
    ) {
      nextVersion = d4Result.detectedVersion;
    }
    changedD4DataFiles = d4Result.changedDataFiles;
    incomingEntries.push(...d4Result.entries);
  }

  if (!options?.skipCommunity) {
    const communityResult = await syncCommunityUndocumentedChanges({
      fetchImpl: options?.fetchImpl,
      fallbackPatch: nextVersion === "unknown" ? "latest" : nextVersion,
    });
    warnings.push(...communityResult.warnings);
    for (const s of communityResult.sourcesUsed) sourcesUsed.add(s);
    incomingEntries.push(...communityResult.entries);
  }

  if (options?.recordUndocumentedChange) {
    const rec = options.recordUndocumentedChange;
    const recPatch = rec.patch ?? (nextVersion === "unknown" ? "latest" : nextVersion);
    const recCategory = rec.category ?? "Community & Undocumented Changes";
    incomingEntries.push({
      patch: recPatch,
      date: new Date().toISOString().slice(0, 10),
      category: recCategory,
      classes: rec.classes?.length
        ? rec.classes
        : detectClasses(`${rec.title} ${rec.summary}`),
      title: rec.title,
      summary: rec.summary,
      keywords: Array.from(
        new Set([
          "undocumented",
          "community",
          ...extractKeywords(rec.title, rec.summary, recCategory),
        ])
      ).slice(0, 10),
      sourceType: "community_undocumented",
      verificationStatus: rec.verificationStatus ?? "community_reported",
      sourceName: rec.sourceName ?? "User / Community Reported",
      sourceUrl: rec.sourceUrl,
    });
  }

  if (sourcesUsed.size === 0) {
    sourcesUsed.add(BLIZZARD_D4_FEED_URL);
    sourcesUsed.add(D4GUIDES_PATCH_NOTES_URL);
    sourcesUsed.add(`https://github.com/${D4DATA_GITHUB_REPO}`);
  }

  const byKey = new Map<string, ChangelogEntry>();
  for (const entry of existing.entries) {
    byKey.set(dedupeKey(entry), entry);
  }

  let addedEntries = 0;
  for (const entry of incomingEntries) {
    const key = dedupeKey(entry);
    if (!byKey.has(key)) {
      addedEntries += 1;
    }
    byKey.set(key, entry);
  }

  const mergedEntries = Array.from(byKey.values()).sort((a, b) => {
    const patchCmp = comparePatchVersions(b.patch, a.patch);
    if (patchCmp !== 0) return patchCmp;
    return b.date.localeCompare(a.date);
  });

  const syncedAt = new Date().toISOString();
  const capped = mergedEntries.slice(0, 150);
  const nextChangelog: Changelog = {
    activeVersion: nextVersion,
    buildId: nextBuildId,
    lastSyncedAt: syncedAt,
    sources: Array.from(sourcesUsed),
    entries: capped,
  };

  await store.writeChangelog(nextChangelog);

  return {
    activeSeason: activeSeasonConfig.activeSeason,
    switchedSeason,
    previousVersion: existing.activeVersion,
    activeVersion: nextChangelog.activeVersion,
    previousBuildId: existing.buildId,
    buildId: nextChangelog.buildId,
    addedEntries,
    totalEntries: nextChangelog.entries.length,
    countsBySourceType: {
      official_patch_notes: capped.filter(
        (e) => e.sourceType === "official_patch_notes"
      ).length,
      datamined: capped.filter((e) => e.sourceType === "datamined").length,
      community_undocumented: capped.filter(
        (e) => e.sourceType === "community_undocumented"
      ).length,
    },
    changedD4DataFiles,
    sourcesUsed: nextChangelog.sources,
    warnings,
    syncedAt,
  };
}
