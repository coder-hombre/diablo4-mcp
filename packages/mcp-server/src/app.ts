import crypto from "node:crypto";
import express, { Express, NextFunction, Request, Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  CharacterPatchSchema,
  compareGearItems,
  DataStore,
  GearCompareIngestSchema,
  GearItemSchema,
  GearSlotSchema,
  GearTooltipIngestSchema,
  InventoryKeysIngestSchema,
  SeasonalItemIngestSchema,
  StatSheetIngestSchema,
} from "@d4-mcp/shared";
import { FetchLike } from "@d4-mcp/sync-engine";
import { createD4McpServer } from "./mcp.js";

export interface ServerAppOptions {
  dataDir?: string;
  store?: DataStore;
  mcpPathPrefix?: string;
  ingestApiKey?: string;
  syncFetchImpl?: FetchLike;
}

export function normalizePathPrefix(prefix?: string): string {
  if (!prefix) return "";
  const trimmed = prefix.trim();
  if (!trimmed || trimmed === "/") return "";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, "");
}

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === "127.0.0.1" ||
    remoteAddress === "::1" ||
    remoteAddress === "::ffff:127.0.0.1"
  );
}

function isDirectLocalhostRequest(req: Request): boolean {
  const hasProxyForwardHeaders = Boolean(
    req.headers["tailscale-funnel-request"] ||
      req.headers["cf-connecting-ip"] ||
      req.headers["x-forwarded-for"] ||
      req.headers["x-real-ip"] ||
      req.headers["forwarded"]
  );
  return !hasProxyForwardHeaders && isLoopbackAddress(req.socket.remoteAddress);
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const IngestItemBodySchema = z.union([
  GearTooltipIngestSchema,
  SeasonalItemIngestSchema,
  z.object({
    slot: GearSlotSchema,
    item: GearItemSchema,
  }),
]);

const IngestStateBodySchema = z.union([
  StatSheetIngestSchema,
  InventoryKeysIngestSchema,
  CharacterPatchSchema,
]);

const IngestCompareBodySchema = z.union([
  GearCompareIngestSchema,
  z.object({
    slot: GearSlotSchema,
    equippedItem: GearItemSchema.optional(),
    candidateItem: GearItemSchema,
    notes: z.string().optional(),
  }),
]);

export function createServerApp(options?: ServerAppOptions): {
  app: Express;
  store: DataStore;
  mcpEndpoint: string;
} {
  const store = options?.store ?? new DataStore(options?.dataDir);
  const pathPrefix = normalizePathPrefix(
    options?.mcpPathPrefix ?? process.env.MCP_PATH_PREFIX
  );
  const ingestApiKey = options?.ingestApiKey ?? process.env.INGEST_API_KEY ?? "";
  const mcpEndpoint = `${pathPrefix}/mcp`;

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));

  // Health endpoints
  const healthHandler = async (_req: Request, res: Response) => {
    try {
      const [activeSeason, activeProfile, changelog, character] = await Promise.all([
        store.readActiveSeason(),
        store.readActiveProfile(),
        store.readChangelog(),
        store.readCharacter(),
      ]);
      res.status(200).json({
        status: "ok",
        service: "diablo4-mcp",
        activeSeason: activeSeason.activeSeason,
        activeProfile: activeProfile.activeProfile,
        characterName: character.meta.name,
        characterClass: character.meta.class,
        activeVersion: changelog.activeVersion,
        lastSyncedAt: changelog.lastSyncedAt,
        characterUpdatedAt: character.meta.updatedAt,
      });
    } catch (error) {
      res.status(500).json({
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  app.get("/health", (req: Request, res: Response) => {
    if (pathPrefix && !isDirectLocalhostRequest(req)) {
      res.status(404).end();
      return;
    }
    void healthHandler(req, res);
  });
  if (pathPrefix) {
    app.get(`${pathPrefix}/health`, healthHandler);
  }

  // Streamable HTTP MCP Endpoint (stateless mode)
  app.post(mcpEndpoint, async (req: Request, res: Response) => {
    const rpcBody = req.body as { method?: string; params?: { name?: string } } | undefined;
    if (process.env.VITEST !== "true") {
      const method = rpcBody?.method ?? "unknown";
      const toolName = method === "tools/call" && rpcBody?.params?.name ? ` -> ${rpcBody.params.name}` : "";
      console.log(`[mcp] ${new Date().toLocaleTimeString()} ${method}${toolName}`);
    }

    const mcpServer = createD4McpServer(store, {
      syncFetchImpl: options?.syncFetchImpl,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : "Internal server error",
          },
          id: null,
        });
      }
    }
  });

  const methodNotAllowedMcp = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Use POST for stateless Streamable HTTP MCP requests.",
      },
      id: null,
    });
  };
  app.get(mcpEndpoint, methodNotAllowedMcp);
  app.delete(mcpEndpoint, methodNotAllowedMcp);

  // Localhost-only & API-key protected REST ingestion endpoints
  const requireLocalhost = (req: Request, res: Response, next: NextFunction) => {
    if (!isDirectLocalhostRequest(req)) {
      res.status(403).json({
        error: "Forbidden: ingestion endpoints are restricted to direct localhost requests.",
      });
      return;
    }
    next();
  };

  const requireIngestApiKey = (req: Request, res: Response, next: NextFunction) => {
    if (!ingestApiKey) {
      res.status(503).json({
        error: "INGEST_API_KEY is not configured on the server.",
      });
      return;
    }
    const headerKey = req.header("x-ingest-api-key") ?? "";
    const authHeader = req.header("authorization") ?? "";
    const bearerKey = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const provided = headerKey || bearerKey;
    if (!provided || !constantTimeEqual(provided, ingestApiKey)) {
      res.status(401).json({ error: "Unauthorized: invalid INGEST_API_KEY." });
      return;
    }
    next();
  };

  const getRequestedProfileId = (req: Request): string | undefined => {
    const queryVal = typeof req.query.profile === "string" ? req.query.profile.trim() : "";
    const headerVal = req.header("x-profile-id")?.trim() ?? "";
    return queryVal || headerVal || undefined;
  };

  app.post(
    "/api/ingest/item",
    requireLocalhost,
    requireIngestApiKey,
    async (req: Request, res: Response) => {
      const parsed = IngestItemBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid item ingest payload",
          details: parsed.error.flatten(),
        });
        return;
      }

      try {
        const data = parsed.data;
        const profileId = await store.resolveProfileId(getRequestedProfileId(req));
        if ("kind" in data && data.kind === "seasonal_item") {
          const updated = await store.patchCharacter(
            {
              seasonalLoadout: {
                systemName: data.systemName,
                upsertSlottedItems: [data.item],
              },
            },
            profileId
          );
          if (process.env.VITEST !== "true") {
            console.log(
              `[ingest] ${new Date().toLocaleTimeString()} [${profileId}] seasonal -> ${data.item.name}`
            );
          }
          res.status(200).json({
            status: "ok",
            kind: "seasonal_item",
            profileId,
            updatedAt: updated.meta.updatedAt,
            seasonalLoadout: updated.seasonalLoadout,
          });
          return;
        }

        const updated = await store.patchCharacter(
          {
            gear: {
              [data.slot]: data.item,
            },
          },
          profileId
        );
        if (process.env.VITEST !== "true") {
          console.log(
            `[ingest] ${new Date().toLocaleTimeString()} [${profileId}] gear:${data.slot} -> ${data.item.name} (${data.item.rarity}, IP ${data.item.itemPower})`
          );
        }
        res.status(200).json({
          status: "ok",
          kind: "gear_tooltip",
          profileId,
          slot: data.slot,
          updatedAt: updated.meta.updatedAt,
          item: updated.gear[data.slot],
        });
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  );

  app.post(
    "/api/ingest/state",
    requireLocalhost,
    requireIngestApiKey,
    async (req: Request, res: Response) => {
      const parsed = IngestStateBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid state ingest payload",
          details: parsed.error.flatten(),
        });
        return;
      }

      try {
        const data = parsed.data;
        const profileId = await store.resolveProfileId(getRequestedProfileId(req));
        let patch;
        if ("kind" in data && data.kind === "stat_sheet") {
          patch = {
            meta: data.meta,
            stats: data.stats,
          };
        } else if ("kind" in data && data.kind === "inventory_keys") {
          patch =
            data.mode === "delta"
              ? { inventoryDeltas: data.inventory }
              : { inventory: data.inventory };
        } else {
          patch = data;
        }

        const updated = await store.patchCharacter(patch, profileId);
        if (process.env.VITEST !== "true") {
          const label = "kind" in data ? data.kind : "character_patch";
          console.log(
            `[ingest] ${new Date().toLocaleTimeString()} [${profileId}] state -> ${label}`
          );
        }
        res.status(200).json({
          status: "ok",
          profileId,
          updatedAt: updated.meta.updatedAt,
          meta: updated.meta,
          inventory: updated.inventory,
          stats: updated.stats,
        });
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  );

  app.post(
    "/api/ingest/compare",
    requireLocalhost,
    requireIngestApiKey,
    async (req: Request, res: Response) => {
      const parsed = IngestCompareBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid compare ingest payload",
          details: parsed.error.flatten(),
        });
        return;
      }

      try {
        const data = parsed.data;
        const profileId = await store.resolveProfileId(getRequestedProfileId(req));
        const [character, buildTarget] = await Promise.all([
          store.readCharacter(profileId),
          store.readBuildTarget(profileId),
        ]);

        const equippedBaseline = data.equippedItem ?? character.gear[data.slot];
        const createdAt = new Date().toISOString();
        await store.writePendingComparison(
          {
            createdAt,
            source: "kind" in data ? "screenshot" : "api",
            slot: data.slot,
            equippedItem: equippedBaseline,
            candidateItem: data.candidateItem,
            notes: data.notes,
          },
          profileId
        );

        const comparison = compareGearItems(
          data.slot,
          equippedBaseline,
          data.candidateItem,
          buildTarget
        );

        if (process.env.VITEST !== "true") {
          const vsName = equippedBaseline?.name ?? "(empty)";
          console.log(
            `[ingest] ${new Date().toLocaleTimeString()} [${profileId}] compare:${data.slot} -> ${data.candidateItem.name} vs ${vsName} (verdict: ${comparison.verdict})`
          );
        }

        res.status(200).json({
          status: "ok",
          kind: "gear_compare",
          profileId,
          createdAt,
          comparison,
        });
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  );

  return { app, store, mcpEndpoint };
}
