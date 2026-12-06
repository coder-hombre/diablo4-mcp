import { Changelog, ChangelogEntry, comparePatchVersions, DataStore } from "@d4-mcp/shared";
import {
  BLIZZARD_D4_FEED_URL,
  D4GUIDES_PATCH_NOTES_URL,
  FetchLike,
  syncBlizzardPatchNotes,
} from "./blizzard-feed.js";
import { D4DATA_GITHUB_REPO, syncD4DataMetadata } from "./d4data-sync.js";

export interface SyncRunOptions {
  fetchImpl?: FetchLike;
  githubToken?: string;
  includeSecondary?: boolean;
  skipPatchNotes?: boolean;
  skipD4Data?: boolean;
  switchToSeason?: string;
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
  changedD4DataFiles: string[];
  sourcesUsed: string[];
  warnings: string[];
  syncedAt: string;
}

function dedupeKey(entry: ChangelogEntry): string {
  return `${entry.patch.toLowerCase()}::${entry.title.toLowerCase().replace(/\s+/g, " ").trim()}`;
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
  const nextChangelog: Changelog = {
    activeVersion: nextVersion,
    buildId: nextBuildId,
    lastSyncedAt: syncedAt,
    sources: Array.from(sourcesUsed),
    entries: mergedEntries.slice(0, 100),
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
    changedD4DataFiles,
    sourcesUsed: nextChangelog.sources,
    warnings,
    syncedAt,
  };
}
