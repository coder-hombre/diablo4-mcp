import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  ActiveSeasonConfig,
  ActiveSeasonSchema,
  BuildTarget,
  BuildTargetPatch,
  BuildTargetPatchSchema,
  BuildTargetSchema,
  Changelog,
  ChangelogSchema,
  CharacterPatch,
  CharacterPatchSchema,
  CharacterSchema,
  CharacterState,
  GearSlot,
  PendingComparison,
  PendingComparisonSchema,
  SeasonFarms,
  SeasonFarmsSchema,
} from "./schemas/index.js";

export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  await fs.writeFile(tempPath, serialized, "utf8");
  try {
    await fs.rename(tempPath, filePath);
  } catch (error) {
    // Fallback on Windows if target is briefly locked
    try {
      await fs.copyFile(tempPath, filePath);
      await fs.unlink(tempPath);
    } catch {
      await fs.unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw) as unknown;
}

export function findWorkspaceRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (
      fsSync.existsSync(path.join(current, "data", "seasons", "active.json")) ||
      fsSync.existsSync(path.join(current, ".env")) ||
      fsSync.existsSync(path.join(current, "vitest.config.ts"))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(startDir);
}

export function resolveWorkspacePath(targetPath: string, baseDir?: string): string {
  if (path.isAbsolute(targetPath)) return targetPath;
  return path.resolve(baseDir ?? findWorkspaceRoot(), targetPath);
}

export class DataStore {
  public readonly dataDir: string;

  constructor(dataDir?: string) {
    const rawDir = dataDir ?? process.env.DATA_DIR ?? "./data";
    this.dataDir = resolveWorkspacePath(rawDir);
  }

  public get characterPath(): string {
    return path.join(this.dataDir, "character.json");
  }

  public get characterExamplePath(): string {
    return path.join(this.dataDir, "character.example.json");
  }

  public get buildTargetPath(): string {
    return path.join(this.dataDir, "build-target.json");
  }

  public get buildTargetExamplePath(): string {
    return path.join(this.dataDir, "build-target.example.json");
  }

  public get activeSeasonPath(): string {
    return path.join(this.dataDir, "seasons", "active.json");
  }

  public get changelogPath(): string {
    return path.join(this.dataDir, "changelog.json");
  }

  public get pendingComparePath(): string {
    return path.join(this.dataDir, "pending-compare.json");
  }

  public seasonFarmsPath(seasonId: string): string {
    if (!/^[a-z0-9-]+$/i.test(seasonId)) {
      throw new Error(`Invalid seasonId "${seasonId}". Use alphanumeric characters and hyphens only.`);
    }
    return path.join(this.dataDir, "seasons", seasonId, "farms.json");
  }

  public async readCharacter(): Promise<CharacterState> {
    try {
      const raw = await readJsonFile(this.characterPath);
      return CharacterSchema.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        const rawExample = await readJsonFile(this.characterExamplePath);
        return CharacterSchema.parse(rawExample);
      }
      throw error;
    }
  }

  public async writeCharacter(character: CharacterState): Promise<CharacterState> {
    const validated = CharacterSchema.parse({
      ...character,
      meta: {
        ...character.meta,
        updatedAt: new Date().toISOString(),
      },
    });
    await atomicWriteJson(this.characterPath, validated);
    return validated;
  }

  public async patchCharacter(patchInput: CharacterPatch): Promise<CharacterState> {
    const patch = CharacterPatchSchema.parse(patchInput);
    const current = await this.readCharacter();

    const nextGear: CharacterState["gear"] = { ...current.gear };
    if (patch.gear) {
      for (const [slotKey, itemPatch] of Object.entries(patch.gear)) {
        if (!itemPatch) continue;
        const slot = slotKey as GearSlot;
        const existing = nextGear[slot];

        const applySeasonalModifiers = (
          base: Record<string, string | number | boolean | string[]>,
          modPatch:
            | Record<string, string | number | boolean | string[] | null>
            | null
            | undefined
        ): Record<string, string | number | boolean | string[]> => {
          if (modPatch === null) return {};
          if (modPatch === undefined) return base;
          const result: Record<string, string | number | boolean | string[]> = { ...base };
          for (const [k, v] of Object.entries(modPatch)) {
            if (v === null) {
              delete result[k];
            } else {
              result[k] = v;
            }
          }
          return result;
        };

        if (existing) {
          const isNewItem =
            itemPatch.name !== undefined &&
            itemPatch.name.trim().toLowerCase() !== existing.name.trim().toLowerCase();
          const baseModifiers = isNewItem ? {} : existing.seasonalModifiers;
          const nextAspect =
            itemPatch.aspect === null
              ? undefined
              : itemPatch.aspect !== undefined
                ? itemPatch.aspect
                : isNewItem
                  ? undefined
                  : existing.aspect;

          nextGear[slot] = {
            ...existing,
            ...itemPatch,
            aspect: nextAspect,
            greaterAffixes: itemPatch.greaterAffixes ?? (isNewItem ? [] : existing.greaterAffixes),
            affixes: itemPatch.affixes ?? (isNewItem ? [] : existing.affixes),
            seasonalModifiers: applySeasonalModifiers(
              baseModifiers,
              itemPatch.seasonalModifiers
            ),
          };
        } else {
          // Require full GearItem fields when inserting a brand-new slot
          nextGear[slot] = {
            name: itemPatch.name ?? "Unknown Item",
            rarity: itemPatch.rarity ?? "Legendary",
            itemPower: itemPatch.itemPower ?? 0,
            maxItemPowerForTier: itemPatch.maxItemPowerForTier ?? 800,
            greaterAffixes: itemPatch.greaterAffixes ?? [],
            affixes: itemPatch.affixes ?? [],
            aspect: itemPatch.aspect ?? undefined,
            masterworkLevel: itemPatch.masterworkLevel ?? 0,
            seasonalModifiers: applySeasonalModifiers({}, itemPatch.seasonalModifiers),
            lockedForNow: itemPatch.lockedForNow ?? false,
          };
        }
      }
    }

    const nextSeasonal = { ...current.seasonalLoadout };
    if (patch.seasonalLoadout) {
      if (patch.seasonalLoadout.systemName) {
        nextSeasonal.systemName = patch.seasonalLoadout.systemName;
      }
      if (patch.seasonalLoadout.containers) {
        nextSeasonal.containers = patch.seasonalLoadout.containers;
      }
      if (patch.seasonalLoadout.slottedItems) {
        nextSeasonal.slottedItems = patch.seasonalLoadout.slottedItems;
      }
      if (patch.seasonalLoadout.upsertSlottedItems) {
        const byId = new Map(nextSeasonal.slottedItems.map((item) => [item.id, item]));
        for (const item of patch.seasonalLoadout.upsertSlottedItems) {
          byId.set(item.id, item);
        }
        nextSeasonal.slottedItems = Array.from(byId.values());
      }
      if (patch.seasonalLoadout.removeSlottedItemIds?.length) {
        const removeSet = new Set(patch.seasonalLoadout.removeSlottedItemIds);
        nextSeasonal.slottedItems = nextSeasonal.slottedItems.filter(
          (item) => !removeSet.has(item.id)
        );
      }
    }

    const nextInventory: Record<string, number> = { ...current.inventory };
    if (patch.inventory) {
      for (const [k, v] of Object.entries(patch.inventory)) {
        nextInventory[k] = Math.max(0, v);
      }
    }
    if (patch.inventoryDeltas) {
      for (const [k, delta] of Object.entries(patch.inventoryDeltas)) {
        nextInventory[k] = Math.max(0, (nextInventory[k] ?? 0) + delta);
      }
    }

    const nextStats = {
      ...current.stats,
      ...(patch.stats ?? {}),
      resistances: {
        ...current.stats.resistances,
        ...(patch.stats?.resistances ?? {}),
      },
      resourceStats: {
        ...current.stats.resourceStats,
        ...(patch.stats?.resourceStats ?? {}),
      },
      extra: {
        ...current.stats.extra,
        ...(patch.stats?.extra ?? {}),
      },
    };

    const merged: CharacterState = {
      meta: {
        ...current.meta,
        ...(patch.meta ?? {}),
        updatedAt: new Date().toISOString(),
      },
      gear: nextGear,
      seasonalLoadout: nextSeasonal,
      inventory: nextInventory,
      stats: nextStats,
    };

    return this.writeCharacter(merged);
  }

  public async readBuildTarget(): Promise<BuildTarget> {
    try {
      const raw = await readJsonFile(this.buildTargetPath);
      return BuildTargetSchema.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        const rawExample = await readJsonFile(this.buildTargetExamplePath);
        return BuildTargetSchema.parse(rawExample);
      }
      throw error;
    }
  }

  public async writeBuildTarget(buildTarget: BuildTarget): Promise<BuildTarget> {
    const validated = BuildTargetSchema.parse(buildTarget);
    await atomicWriteJson(this.buildTargetPath, validated);
    return validated;
  }

  public async patchBuildTarget(patchInput: BuildTargetPatch): Promise<BuildTarget> {
    const patch = BuildTargetPatchSchema.parse(patchInput);
    const current = await this.readBuildTarget();

    const nextSlots: BuildTarget["slots"] = { ...current.slots };
    if (patch.slots) {
      for (const [slotKey, slotPatch] of Object.entries(patch.slots)) {
        if (!slotPatch) continue;
        const slot = slotKey as GearSlot;
        const existing = nextSlots[slot];
        if (existing) {
          nextSlots[slot] = {
            ...existing,
            ...slotPatch,
            requiredAffixes: slotPatch.requiredAffixes ?? existing.requiredAffixes,
            preferredGreaterAffixes:
              slotPatch.preferredGreaterAffixes ?? existing.preferredGreaterAffixes,
            requiredSeasonalModifiers: slotPatch.requiredSeasonalModifiers
              ? { ...existing.requiredSeasonalModifiers, ...slotPatch.requiredSeasonalModifiers }
              : existing.requiredSeasonalModifiers,
          };
        } else {
          nextSlots[slot] = {
            name: slotPatch.name ?? "Target Item",
            rarity: slotPatch.rarity ?? "Legendary",
            minItemPower: slotPatch.minItemPower ?? 800,
            requiredAffixes: slotPatch.requiredAffixes ?? [],
            preferredGreaterAffixes: slotPatch.preferredGreaterAffixes ?? [],
            requiredAspect: slotPatch.requiredAspect,
            minMasterworkLevel: slotPatch.minMasterworkLevel ?? 8,
            requiredSeasonalModifiers: slotPatch.requiredSeasonalModifiers ?? {},
            priority: slotPatch.priority ?? 5,
            notes: slotPatch.notes,
          };
        }
      }
    }

    const merged: BuildTarget = {
      buildName: patch.buildName ?? current.buildName,
      class: patch.class ?? current.class,
      priorityOrder: patch.priorityOrder ?? current.priorityOrder,
      slots: nextSlots,
      seasonalGoals: patch.seasonalGoals ?? current.seasonalGoals,
      statTargets: {
        ...current.statTargets,
        ...(patch.statTargets ?? {}),
      },
      notes: patch.notes ?? current.notes,
    };

    return this.writeBuildTarget(merged);
  }

  public async readActiveSeason(): Promise<ActiveSeasonConfig> {
    const raw = await readJsonFile(this.activeSeasonPath);
    return ActiveSeasonSchema.parse(raw);
  }

  public async setActiveSeason(seasonId: string): Promise<ActiveSeasonConfig> {
    // Ensure target season farms.json exists and is valid before switching
    await this.readSeasonFarms(seasonId);
    const next: ActiveSeasonConfig = {
      activeSeason: seasonId,
      updatedAt: new Date().toISOString(),
    };
    await atomicWriteJson(this.activeSeasonPath, next);
    return next;
  }

  public async listAvailableSeasons(): Promise<string[]> {
    const seasonsDir = path.join(this.dataDir, "seasons");
    const entries = await fs.readdir(seasonsDir, { withFileTypes: true });
    const seasons: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(seasonsDir, entry.name, "farms.json");
      try {
        await fs.access(candidate);
        seasons.push(entry.name);
      } catch {
        // Ignore directories without farms.json
      }
    }
    return seasons.sort();
  }

  public async readSeasonFarms(seasonId?: string): Promise<SeasonFarms> {
    const resolvedSeason = seasonId ?? (await this.readActiveSeason()).activeSeason;
    const raw = await readJsonFile(this.seasonFarmsPath(resolvedSeason));
    return SeasonFarmsSchema.parse(raw);
  }

  public async writeSeasonFarms(seasonId: string, farms: SeasonFarms): Promise<SeasonFarms> {
    const validated = SeasonFarmsSchema.parse({
      ...farms,
      seasonId,
    });
    await atomicWriteJson(this.seasonFarmsPath(seasonId), validated);
    return validated;
  }

  public async readChangelog(): Promise<Changelog> {
    const raw = await readJsonFile(this.changelogPath);
    return ChangelogSchema.parse(raw);
  }

  public async writeChangelog(changelog: Changelog): Promise<Changelog> {
    const validated = ChangelogSchema.parse(changelog);
    await atomicWriteJson(this.changelogPath, validated);
    return validated;
  }

  public async readPendingComparison(): Promise<PendingComparison | null> {
    try {
      const raw = await readJsonFile(this.pendingComparePath);
      return PendingComparisonSchema.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  public async writePendingComparison(
    comparison: PendingComparison
  ): Promise<PendingComparison> {
    const validated = PendingComparisonSchema.parse(comparison);
    await atomicWriteJson(this.pendingComparePath, validated);
    return validated;
  }

  public async clearPendingComparison(): Promise<void> {
    await fs.unlink(this.pendingComparePath).catch((err: NodeJS.ErrnoException) => {
      if (err?.code !== "ENOENT") throw err;
    });
  }
}
