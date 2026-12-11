import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  analyzeGaps,
  buildFarmingPlan,
  BuildTargetPatchSchema,
  CharacterPatchSchema,
  compareGearItems,
  DataStore,
  GearItemSchema,
  GearSlotSchema,
  searchChangelog,
  searchFarmReference,
} from "@d4-mcp/shared";
import { FetchLike, runSeasonDataSync } from "@d4-mcp/sync-engine";

export interface D4McpServerOptions {
  syncFetchImpl?: FetchLike;
}

function jsonTextResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function createD4McpServer(
  store: DataStore,
  options?: D4McpServerOptions
): McpServer {
  const server = new McpServer(
    {
      name: "diablo4-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // 1. get_farming_plan
  server.registerTool(
    "get_farming_plan",
    {
      title: "Get Ranked Diablo 4 Farming Plan",
      description:
        "Primary Diablo 4 decision engine. Diffs live character gear, seasonal loadout, stats, and inventory keys against the target build, cross-references the active season's farms, boss loot tables, crafting recipes, seasonal passives, and recent patch notes, and returns a ranked farming plan with Torment tier guidance and key-spending order. Defaults to the currently active character profile unless profileId (or character name) is specified.",
      inputSchema: {
        focus: z
          .enum(["all", "gear", "seasonal", "keys", "bossing"])
          .optional()
          .describe("Optional focus area to prioritize (defaults to 'all')."),
        timeBudgetMinutes: z
          .number()
          .int()
          .min(5)
          .max(480)
          .optional()
          .describe("Optional play session duration in minutes to size the plan."),
        profileId: z
          .string()
          .optional()
          .describe("Optional character profile ID or character name (defaults to the active character)."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ focus, timeBudgetMinutes, profileId }) => {
      const resolvedProfile = await store.resolveProfileId(profileId);
      const [character, buildTarget, farms, changelog] = await Promise.all([
        store.readCharacter(resolvedProfile),
        store.readBuildTarget(resolvedProfile),
        store.readSeasonFarms(),
        store.readChangelog(),
      ]);

      const plan = buildFarmingPlan(character, buildTarget, farms, changelog, {
        focus: focus ?? "all",
        timeBudgetMinutes,
      });
      return jsonTextResult({
        profileId: resolvedProfile,
        ...plan,
      });
    }
  );

  // 2. get_character_state
  server.registerTool(
    "get_character_state",
    {
      title: "Get Character State & Build Gaps",
      description:
        "Reads a Diablo 4 character's state (gear, seasonal loadout, inventory keys/materials, stats, meta) and/or target build and programmatic gap analysis. Filterable by section and optional profileId (or character name).",
      inputSchema: {
        section: z
          .enum(["all", "gear", "seasonal", "inventory", "stats", "build", "gaps"])
          .optional()
          .describe("Section to return (defaults to 'all')."),
        profileId: z
          .string()
          .optional()
          .describe("Optional character profile ID or character name (defaults to the active character)."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ section, profileId }) => {
      const targetSection = section ?? "all";
      const resolvedProfile = await store.resolveProfileId(profileId);
      const [character, buildTarget] = await Promise.all([
        store.readCharacter(resolvedProfile),
        store.readBuildTarget(resolvedProfile),
      ]);

      if (targetSection === "gear") {
        return jsonTextResult({ profileId: resolvedProfile, meta: character.meta, gear: character.gear });
      }
      if (targetSection === "seasonal") {
        return jsonTextResult({
          profileId: resolvedProfile,
          meta: character.meta,
          seasonalLoadout: character.seasonalLoadout,
          seasonalGoals: buildTarget.seasonalGoals,
        });
      }
      if (targetSection === "inventory") {
        return jsonTextResult({
          profileId: resolvedProfile,
          meta: {
            name: character.meta.name,
            gold: character.meta.gold,
            updatedAt: character.meta.updatedAt,
          },
          inventory: character.inventory,
        });
      }
      if (targetSection === "stats") {
        return jsonTextResult({
          profileId: resolvedProfile,
          meta: character.meta,
          stats: character.stats,
          statTargets: buildTarget.statTargets,
        });
      }
      if (targetSection === "build") {
        return jsonTextResult({ profileId: resolvedProfile, buildTarget });
      }
      if (targetSection === "gaps") {
        return jsonTextResult({
          profileId: resolvedProfile,
          meta: character.meta,
          buildName: buildTarget.buildName,
          gaps: analyzeGaps(character, buildTarget),
        });
      }

      return jsonTextResult({
        profileId: resolvedProfile,
        character,
        buildTarget,
        gaps: analyzeGaps(character, buildTarget),
      });
    }
  );

  // 3. update_character_state
  server.registerTool(
    "update_character_state",
    {
      title: "Update Character State or Build Targets",
      description:
        "Validates and merges partial updates from chat into a character's character.json and/or build-target.json: new gear drops, locking/unlocking a slot, key count changes (absolute or deltas), Torment tier bumps, seasonal loadout updates, or build target edits. To delete a key inside gear[slot].seasonalModifiers, pass { key: null } or set seasonalModifiers: null to clear all modifiers on that slot; equipping a new item name automatically clears the previous item's seasonalModifiers and aspect. Targets the active character unless profileId (or character name) is specified.",
      inputSchema: {
        profileId: z
          .string()
          .optional()
          .describe("Optional character profile ID or character name (defaults to the active character)."),
        characterPatch: CharacterPatchSchema.optional().describe(
          "Partial character updates (meta, gear slots, seasonalLoadout, inventory, inventoryDeltas, stats)."
        ),
        buildTargetPatch: BuildTargetPatchSchema.optional().describe(
          "Optional partial updates to build-target.json (slot targets, priorityOrder, seasonalGoals, statTargets, notes)."
        ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ profileId, characterPatch, buildTargetPatch }) => {
      if (!characterPatch && !buildTargetPatch) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "Provide at least one of characterPatch or buildTargetPatch.",
            },
          ],
        };
      }

      const resolvedProfile = await store.resolveProfileId(profileId);
      let updatedCharacter = await store.readCharacter(resolvedProfile);
      let updatedBuild = await store.readBuildTarget(resolvedProfile);

      if (characterPatch) {
        updatedCharacter = await store.patchCharacter(characterPatch, resolvedProfile);
      }
      if (buildTargetPatch) {
        updatedBuild = await store.patchBuildTarget(buildTargetPatch, resolvedProfile);
      }

      return jsonTextResult({
        status: "updated",
        profileId: resolvedProfile,
        updatedAt: updatedCharacter.meta.updatedAt,
        character: updatedCharacter,
        buildTarget: updatedBuild,
        gapsSummary: analyzeGaps(updatedCharacter, updatedBuild).summary,
      });
    }
  );

  // 4. get_farm_reference
  server.registerTool(
    "get_farm_reference",
    {
      title: "Search Active Season Farm Reference",
      description:
        "Searches the active season's farms.json by item name, gear slot, boss name, material/key, crafting recipe, seasonal passive, or activity.",
      inputSchema: {
        query: z
          .string()
          .default("")
          .describe("Search terms (e.g. 'Fractured Winterglass', 'Belial', 'amulet', 'cruxes'). Empty returns full active season reference."),
        section: z
          .enum(["all", "activities", "bosses", "slots", "recipes", "passives"])
          .optional()
          .describe("Optional section filter (defaults to 'all')."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query, section }) => {
      const farms = await store.readSeasonFarms();
      const result = searchFarmReference(farms, query ?? "", section ?? "all");
      return jsonTextResult(result);
    }
  );

  // 5. get_season_changelog
  server.registerTool(
    "get_season_changelog",
    {
      title: "Query Season Patch Notes, Datamined & Undocumented Community Changes",
      description:
        "Searches synced Diablo 4 changelog entries in data/changelog.json by minimum patch version, class, keyword, or sourceType. Strictly distinguishes 'official_patch_notes' (Blizzard official), 'datamined' (DiabloTools/d4data & datamining), and 'community_undocumented' (stealth changes & community-discovered findings not listed in official patch notes). Always label unofficial/undocumented items clearly when presenting them to the user.",
      inputSchema: {
        sincePatch: z
          .string()
          .optional()
          .describe("Minimum patch version to include (e.g. '3.3.0')."),
        class: z
          .string()
          .optional()
          .describe("Filter entries relevant to a Diablo 4 class (e.g. 'Sorcerer')."),
        keyword: z
          .string()
          .optional()
          .describe("Keyword filter across titles, summaries, and tags."),
        sourceType: z
          .enum(["all", "official_patch_notes", "datamined", "community_undocumented"])
          .optional()
          .describe(
            "Filter by provenance: 'official_patch_notes', 'datamined', 'community_undocumented', or 'all' (default)."
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Maximum number of entries to return (default 25)."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ sincePatch, class: className, keyword, sourceType, limit }) => {
      const changelog = await store.readChangelog();
      const result = searchChangelog(changelog, {
        sincePatch,
        className,
        keyword,
        sourceType: sourceType ?? "all",
        limit,
      });
      return jsonTextResult(result);
    }
  );

  // 6. sync_season_data
  server.registerTool(
    "sync_season_data",
    {
      title: "Sync Patch Notes, d4data & Community Undocumented Changes",
      description:
        "Syncs official Blizzard patch notes, d4guides summaries, DiabloTools/d4data datamined metadata, and community-discovered undocumented/stealth changes (Wowhead D4 RSS & Reddit r/diablo4), keeping each source type strictly labeled. Can also record a user-reported undocumented change or switch data/seasons/active.json to another season folder.",
      inputSchema: {
        switchToSeason: z
          .string()
          .optional()
          .describe("Optional season folder ID to activate in data/seasons/active.json (e.g. 'season-17')."),
        skipPatchNotes: z
          .boolean()
          .optional()
          .describe("Skip fetching Blizzard / d4guides official patch notes."),
        skipD4Data: z
          .boolean()
          .optional()
          .describe("Skip querying DiabloTools/d4data on GitHub."),
        skipCommunity: z
          .boolean()
          .optional()
          .describe("Skip fetching community/undocumented changes (Wowhead / Reddit r/diablo4)."),
        recordUndocumentedChange: z
          .object({
            title: z.string().min(1),
            summary: z.string().min(1),
            category: z.string().optional(),
            classes: z.array(z.string()).optional(),
            patch: z.string().optional(),
            verificationStatus: z
              .enum(["community_verified", "community_reported"])
              .optional(),
            sourceName: z.string().optional(),
            sourceUrl: z.string().optional(),
          })
          .optional()
          .describe(
            "Optional community-discovered or undocumented stealth change to record directly into changelog.json (strictly tagged as community_undocumented)."
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({
      switchToSeason,
      skipPatchNotes,
      skipD4Data,
      skipCommunity,
      recordUndocumentedChange,
    }) => {
      try {
        const report = await runSeasonDataSync(store, {
          fetchImpl: options?.syncFetchImpl,
          switchToSeason,
          skipPatchNotes,
          skipD4Data,
          skipCommunity,
          recordUndocumentedChange,
        });
        const availableSeasons = await store.listAvailableSeasons();
        return jsonTextResult({
          ...report,
          availableSeasons,
        });
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Sync failed: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
        };
      }
    }
  );

  // 7. compare_gear
  server.registerTool(
    "compare_gear",
    {
      title: "Compare Two Gear Items Against Target Build",
      description:
        "Evaluates a candidate gear drop against the currently equipped item (and target build in build-target.json) without modifying character.json. Call with NO arguments to inspect the latest side-by-side comparison screenshot captured via /api/ingest/compare for the active character, or pass slot + candidateItem (and optional equippedItem / profileId) directly from chat. Returns a clear upgrade/sidegrade/keep_equipped verdict, Item Power & affix diffs, seasonal modifier diffs, and required Masterworking/imprinting actions.",
      inputSchema: {
        profileId: z
          .string()
          .optional()
          .describe("Optional character profile ID or character name (defaults to the active character)."),
        slot: GearSlotSchema.optional().describe(
          "Gear slot to compare (required only when passing candidateItem directly from chat; omit to use the latest comparison screenshot)."
        ),
        candidateItem: GearItemSchema.optional().describe(
          "Optional candidate item to compare against equipped gear. Omit to inspect the latest captured side-by-side comparison screenshot."
        ),
        equippedItem: GearItemSchema.optional().describe(
          "Optional override for the equipped item (defaults to character.json's equipped item in that slot)."
        ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ profileId, slot, candidateItem, equippedItem }) => {
      const resolvedProfile = await store.resolveProfileId(profileId);
      const [character, buildTarget] = await Promise.all([
        store.readCharacter(resolvedProfile),
        store.readBuildTarget(resolvedProfile),
      ]);

      if (candidateItem) {
        if (!slot) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: "When providing candidateItem directly, you must also provide slot.",
              },
            ],
          };
        }
        const resolvedEquipped = equippedItem ?? character.gear[slot];
        const comparison = compareGearItems(
          slot,
          resolvedEquipped,
          candidateItem,
          buildTarget
        );
        return jsonTextResult({
          profileId: resolvedProfile,
          source: "mcp_direct",
          comparison,
        });
      }

      const pending = await store.readPendingComparison(resolvedProfile);
      if (!pending) {
        return jsonTextResult({
          status: "no_pending_comparison",
          profileId: resolvedProfile,
          message:
            "No side-by-side comparison screenshot is queued for this character yet. Snap a side-by-side tooltip screenshot in Diablo 4 (equipped item next to a new drop) or pass slot + candidateItem directly.",
        });
      }

      const resolvedEquipped = pending.equippedItem ?? character.gear[pending.slot];
      const comparison = compareGearItems(
        pending.slot,
        resolvedEquipped,
        pending.candidateItem,
        buildTarget
      );

      return jsonTextResult({
        status: "ok",
        profileId: resolvedProfile,
        source: pending.source,
        createdAt: pending.createdAt,
        notes: pending.notes,
        comparison,
      });
    }
  );

  // 8. manage_characters
  server.registerTool(
    "manage_characters",
    {
      title: "Manage Multiple Diablo 4 Characters",
      description:
        "List, create, switch between, or delete Diablo 4 character profiles. Switching the active character automatically routes future screenshot captures, comparisons, and farming plans to that character.",
      inputSchema: {
        action: z
          .enum(["list", "switch", "create", "delete"])
          .describe("Operation to perform on character profiles."),
        profileId: z
          .string()
          .optional()
          .describe(
            "Profile ID (or character name when switching/deleting). For 'create', a short slug like 'kael-spiritborn' (defaults to slugified name)."
          ),
        name: z
          .string()
          .min(1)
          .optional()
          .describe("Character display name (required for action='create')."),
        class: z
          .string()
          .min(1)
          .optional()
          .describe("Diablo 4 class, e.g. 'Spiritborn', 'Barbarian', 'Sorcerer', 'Necromancer', 'Rogue', 'Druid', 'Paladin', 'Warlock' (required for action='create')."),
        buildName: z
          .string()
          .optional()
          .describe("Target build name for action='create' (e.g. 'Quill Volley Spiritborn')."),
        tormentTier: z.number().int().min(0).optional(),
        comfortableBossTormentTier: z.number().int().min(0).optional(),
        paragonLevel: z.number().int().min(0).optional(),
        gold: z.number().min(0).optional(),
        copyFromProfile: z
          .string()
          .optional()
          .describe("Optional existing profile ID/name to clone gear/build from when creating an alt."),
        activate: z
          .boolean()
          .optional()
          .describe("Whether to immediately switch to the newly created character (defaults to true)."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        if (args.action === "list") {
          const [active, profiles] = await Promise.all([
            store.readActiveProfile(),
            store.listProfiles(),
          ]);
          return jsonTextResult({
            activeProfile: active.activeProfile,
            totalProfiles: profiles.length,
            profiles,
          });
        }

        if (args.action === "switch") {
          if (!args.profileId) {
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: "Provide profileId (or character name) to switch to.",
                },
              ],
            };
          }
          const switched = await store.setActiveProfile(args.profileId);
          const character = await store.readCharacter(switched.activeProfile);
          const buildTarget = await store.readBuildTarget(switched.activeProfile);
          return jsonTextResult({
            status: "switched",
            activeProfile: switched.activeProfile,
            characterName: character.meta.name,
            class: character.meta.class,
            buildName: buildTarget.buildName,
            tormentTier: character.meta.tormentTier,
          });
        }

        if (args.action === "create") {
          if (!args.name || !args.class) {
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: "Both 'name' and 'class' are required when action='create'.",
                },
              ],
            };
          }
          const rawId = args.profileId ?? args.name;
          const created = await store.createProfile(rawId, {
            name: args.name,
            class: args.class,
            buildName: args.buildName,
            tormentTier: args.tormentTier,
            comfortableBossTormentTier: args.comfortableBossTormentTier,
            paragonLevel: args.paragonLevel,
            gold: args.gold,
            copyFromProfile: args.copyFromProfile,
            activate: args.activate ?? true,
          });
          return jsonTextResult({
            status: "created",
            profileId: created.profileId,
            activated: created.activated,
            character: created.character.meta,
            buildName: created.buildTarget.buildName,
          });
        }

        if (args.action === "delete") {
          if (!args.profileId) {
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: "Provide profileId (or character name) to delete.",
                },
              ],
            };
          }
          const deleted = await store.deleteProfile(args.profileId);
          return jsonTextResult({
            status: "deleted",
            ...deleted,
          });
        }

        return {
          isError: true,
          content: [{ type: "text" as const, text: `Unsupported action: ${String(args.action)}` }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Character management error: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
        };
      }
    }
  );

  return server;
}
