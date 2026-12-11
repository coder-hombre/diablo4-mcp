import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  ActiveProfileConfig,
  ActiveProfileSchema,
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

export interface ProfileSummary {
  profileId: string;
  isActive: boolean;
  name: string;
  class: string;
  buildName: string;
  tormentTier: number;
  comfortableBossTormentTier: number;
  paragonLevel: number;
  updatedAt: string;
}

export interface CreateProfileOptions {
  name: string;
  class: string;
  buildName?: string;
  tormentTier?: number;
  comfortableBossTormentTier?: number;
  paragonLevel?: number;
  gold?: number;
  activeSeason?: string;
  seasonalSystemName?: string;
  copyFromProfile?: string;
  activate?: boolean;
}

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

  public get profilesDir(): string {
    return path.join(this.dataDir, "profiles");
  }

  public get activeProfilePath(): string {
    return path.join(this.profilesDir, "active.json");
  }

  public normalizeProfileId(rawId: string): string {
    const slug = rawId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!slug) {
      throw new Error(`Invalid profileId "${rawId}". Use letters, numbers, or hyphens.`);
    }
    return slug;
  }

  public characterPathFor(profileId = "default"): string {
    if (profileId === "default") {
      return path.join(this.dataDir, "character.json");
    }
    const id = this.normalizeProfileId(profileId);
    return path.join(this.profilesDir, id, "character.json");
  }

  public buildTargetPathFor(profileId = "default"): string {
    if (profileId === "default") {
      return path.join(this.dataDir, "build-target.json");
    }
    const id = this.normalizeProfileId(profileId);
    return path.join(this.profilesDir, id, "build-target.json");
  }

  public pendingComparePathFor(profileId = "default"): string {
    if (profileId === "default") {
      return path.join(this.dataDir, "pending-compare.json");
    }
    const id = this.normalizeProfileId(profileId);
    return path.join(this.profilesDir, id, "pending-compare.json");
  }

  public get characterPath(): string {
    return this.characterPathFor("default");
  }

  public get characterExamplePath(): string {
    return path.join(this.dataDir, "character.example.json");
  }

  public get buildTargetPath(): string {
    return this.buildTargetPathFor("default");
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
    return this.pendingComparePathFor("default");
  }

  public async readActiveProfile(): Promise<ActiveProfileConfig> {
    try {
      const raw = await readJsonFile(this.activeProfilePath);
      return ActiveProfileSchema.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return {
          activeProfile: "default",
          updatedAt: new Date(0).toISOString(),
        };
      }
      throw error;
    }
  }

  public async resolveProfileId(profileIdOrName?: string): Promise<string> {
    if (!profileIdOrName || !profileIdOrName.trim()) {
      return (await this.readActiveProfile()).activeProfile;
    }
    const raw = profileIdOrName.trim();
    if (raw.toLowerCase() === "default") return "default";
    const profiles = await this.listProfiles();
    const byId = profiles.find(
      (p) => p.profileId.toLowerCase() === raw.toLowerCase()
    );
    if (byId) return byId.profileId;
    const byName = profiles.find(
      (p) => p.name.toLowerCase() === raw.toLowerCase()
    );
    if (byName) return byName.profileId;
    return this.normalizeProfileId(raw);
  }

  public async setActiveProfile(profileIdOrName: string): Promise<ActiveProfileConfig> {
    const resolved = await this.resolveProfileId(profileIdOrName);
    // Validate that the profile exists and parses cleanly
    await this.readCharacterById(resolved);
    const next: ActiveProfileConfig = {
      activeProfile: resolved,
      updatedAt: new Date().toISOString(),
    };
    await atomicWriteJson(this.activeProfilePath, next);
    return next;
  }

  private async readCharacterById(resolvedId: string): Promise<CharacterState> {
    const targetPath = this.characterPathFor(resolvedId);
    try {
      const raw = await readJsonFile(targetPath);
      return CharacterSchema.parse(raw);
    } catch (error) {
      if (resolvedId === "default" && (error as NodeJS.ErrnoException)?.code === "ENOENT") {
        const rawExample = await readJsonFile(this.characterExamplePath);
        return CharacterSchema.parse(rawExample);
      }
      throw error;
    }
  }

  private async readBuildTargetById(resolvedId: string): Promise<BuildTarget> {
    const targetPath = this.buildTargetPathFor(resolvedId);
    try {
      const raw = await readJsonFile(targetPath);
      return BuildTargetSchema.parse(raw);
    } catch (error) {
      if (resolvedId === "default" && (error as NodeJS.ErrnoException)?.code === "ENOENT") {
        const rawExample = await readJsonFile(this.buildTargetExamplePath);
        return BuildTargetSchema.parse(rawExample);
      }
      throw error;
    }
  }

  public async listProfiles(): Promise<ProfileSummary[]> {
    const active = (await this.readActiveProfile()).activeProfile;
    const ids = new Set<string>(["default"]);

    try {
      const entries = await fs.readdir(this.profilesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(this.profilesDir, entry.name, "character.json");
        try {
          await fs.access(candidate);
          ids.add(entry.name);
        } catch {
          // Ignore folders without character.json
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }

    const summaries: ProfileSummary[] = [];
    for (const id of Array.from(ids).sort()) {
      try {
        const [char, build] = await Promise.all([
          this.readCharacterById(id),
          this.readBuildTargetById(id),
        ]);
        summaries.push({
          profileId: id,
          isActive: id === active,
          name: char.meta.name,
          class: char.meta.class,
          buildName: build.buildName,
          tormentTier: char.meta.tormentTier,
          comfortableBossTormentTier: char.meta.comfortableBossTormentTier,
          paragonLevel: char.meta.paragonLevel,
          updatedAt: char.meta.updatedAt,
        });
      } catch {
        // Skip unreadable profile directories
      }
    }

    return summaries;
  }

  public async createProfile(
    rawProfileId: string,
    options: CreateProfileOptions
  ): Promise<{
    profileId: string;
    activated: boolean;
    character: CharacterState;
    buildTarget: BuildTarget;
  }> {
    const profileId = this.normalizeProfileId(rawProfileId);
    if (profileId === "default") {
      throw new Error('Cannot create profile "default" — it already exists as the primary profile.');
    }

    const charPath = this.characterPathFor(profileId);
    if (fsSync.existsSync(charPath)) {
      throw new Error(`Profile "${profileId}" already exists.`);
    }

    let baseCharacter: CharacterState;
    let baseBuild: BuildTarget;

    if (options.copyFromProfile) {
      const sourceId = await this.resolveProfileId(options.copyFromProfile);
      baseCharacter = await this.readCharacter(sourceId);
      baseBuild = await this.readBuildTarget(sourceId);
    } else {
      const activeSeason =
        options.activeSeason ?? (await this.readActiveSeason()).activeSeason;
      baseCharacter = {
        meta: {
          name: options.name,
          class: options.class,
          activeSeason,
          tormentTier: options.tormentTier ?? 1,
          comfortableBossTormentTier:
            options.comfortableBossTormentTier ?? options.tormentTier ?? 1,
          paragonLevel: options.paragonLevel ?? 0,
          gold: options.gold ?? 0,
          updatedAt: new Date().toISOString(),
        },
        gear: {},
        seasonalLoadout: {
          systemName: options.seasonalSystemName ?? "Seasonal Loadout",
          containers: [],
          slottedItems: [],
        },
        inventory: {},
        stats: {
          armor: 0,
          resistances: {},
          critChance: 0,
          critDamage: 0,
          attackSpeed: 0,
          cooldownReduction: 0,
          resourceStats: {},
          extra: {},
        },
      };
      baseBuild = {
        buildName: options.buildName ?? `${options.class} Endgame Build`,
        class: options.class,
        priorityOrder: [
          "weapon",
          "amulet",
          "helm",
          "chest",
          "gloves",
          "pants",
          "boots",
          "ring1",
          "ring2",
          "offhand",
          "seasonal",
        ],
        slots: {},
        seasonalGoals: [],
        statTargets: {
          armor: 1000,
          resistancesMin: 70,
        },
        notes: "",
      };
    }

    const nextCharacter: CharacterState = {
      ...baseCharacter,
      meta: {
        ...baseCharacter.meta,
        name: options.name,
        class: options.class,
        activeSeason: options.activeSeason ?? baseCharacter.meta.activeSeason,
        tormentTier: options.tormentTier ?? baseCharacter.meta.tormentTier,
        comfortableBossTormentTier:
          options.comfortableBossTormentTier ??
          baseCharacter.meta.comfortableBossTormentTier,
        paragonLevel: options.paragonLevel ?? baseCharacter.meta.paragonLevel,
        gold: options.gold ?? baseCharacter.meta.gold,
        updatedAt: new Date().toISOString(),
      },
    };

    const nextBuild: BuildTarget = {
      ...baseBuild,
      buildName: options.buildName ?? baseBuild.buildName,
      class: options.class,
    };

    const savedCharacter = await this.writeCharacter(nextCharacter, profileId);
    const savedBuild = await this.writeBuildTarget(nextBuild, profileId);

    let activated = false;
    if (options.activate) {
      await this.setActiveProfile(profileId);
      activated = true;
    }

    return {
      profileId,
      activated,
      character: savedCharacter,
      buildTarget: savedBuild,
    };
  }

  public async deleteProfile(profileIdOrName: string): Promise<{ deletedProfileId: string }> {
    const resolved = await this.resolveProfileId(profileIdOrName);
    if (resolved === "default") {
      throw new Error('Cannot delete the "default" profile.');
    }
    const active = (await this.readActiveProfile()).activeProfile;
    if (resolved === active) {
      throw new Error(
        `Cannot delete active profile "${resolved}". Switch to another character first.`
      );
    }
    const dir = path.join(this.profilesDir, resolved);
    if (!fsSync.existsSync(dir)) {
      throw new Error(`Profile "${resolved}" not found.`);
    }
    await fs.rm(dir, { recursive: true, force: true });
    return { deletedProfileId: resolved };
  }

  public seasonFarmsPath(seasonId: string): string {
    if (!/^[a-z0-9-]+$/i.test(seasonId)) {
      throw new Error(`Invalid seasonId "${seasonId}". Use alphanumeric characters and hyphens only.`);
    }
    return path.join(this.dataDir, "seasons", seasonId, "farms.json");
  }

  public async readCharacter(profileId?: string): Promise<CharacterState> {
    const resolved = await this.resolveProfileId(profileId);
    return this.readCharacterById(resolved);
  }

  public async writeCharacter(
    character: CharacterState,
    profileId?: string
  ): Promise<CharacterState> {
    const resolved = await this.resolveProfileId(profileId);
    const validated = CharacterSchema.parse({
      ...character,
      meta: {
        ...character.meta,
        updatedAt: new Date().toISOString(),
      },
    });
    await atomicWriteJson(this.characterPathFor(resolved), validated);
    return validated;
  }

  public async patchCharacter(
    patchInput: CharacterPatch,
    profileId?: string
  ): Promise<CharacterState> {
    const resolved = await this.resolveProfileId(profileId);
    const patch = CharacterPatchSchema.parse(patchInput);
    const current = await this.readCharacter(resolved);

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

    return this.writeCharacter(merged, resolved);
  }

  public async readBuildTarget(profileId?: string): Promise<BuildTarget> {
    const resolved = await this.resolveProfileId(profileId);
    return this.readBuildTargetById(resolved);
  }

  public async writeBuildTarget(
    buildTarget: BuildTarget,
    profileId?: string
  ): Promise<BuildTarget> {
    const resolved = await this.resolveProfileId(profileId);
    const validated = BuildTargetSchema.parse(buildTarget);
    await atomicWriteJson(this.buildTargetPathFor(resolved), validated);
    return validated;
  }

  public async patchBuildTarget(
    patchInput: BuildTargetPatch,
    profileId?: string
  ): Promise<BuildTarget> {
    const resolved = await this.resolveProfileId(profileId);
    const patch = BuildTargetPatchSchema.parse(patchInput);
    const current = await this.readBuildTarget(resolved);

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

    return this.writeBuildTarget(merged, resolved);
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

  public async readPendingComparison(profileId?: string): Promise<PendingComparison | null> {
    const resolved = await this.resolveProfileId(profileId);
    try {
      const raw = await readJsonFile(this.pendingComparePathFor(resolved));
      return PendingComparisonSchema.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  public async writePendingComparison(
    comparison: PendingComparison,
    profileId?: string
  ): Promise<PendingComparison> {
    const resolved = await this.resolveProfileId(profileId);
    const validated = PendingComparisonSchema.parse(comparison);
    await atomicWriteJson(this.pendingComparePathFor(resolved), validated);
    return validated;
  }

  public async clearPendingComparison(profileId?: string): Promise<void> {
    const resolved = await this.resolveProfileId(profileId);
    await fs
      .unlink(this.pendingComparePathFor(resolved))
      .catch((err: NodeJS.ErrnoException) => {
        if (err?.code !== "ENOENT") throw err;
      });
  }
}
