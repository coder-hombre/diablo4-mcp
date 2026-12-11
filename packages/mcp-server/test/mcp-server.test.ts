import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AddressInfo } from "node:net";
import { createServerApp } from "@d4-mcp/mcp-server";
import { FetchLike } from "@d4-mcp/sync-engine";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const seedDataDir = path.join(rootDir, "data");

interface RunningServer {
  baseUrl: string;
  mcpUrl: string;
  server: http.Server;
  dataDir: string;
}

const activeServers: RunningServer[] = [];

async function startTestServer(options?: {
  mcpPathPrefix?: string;
  ingestApiKey?: string;
  syncFetchImpl?: FetchLike;
}): Promise<RunningServer> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "d4-mcp-http-"));
  await fs.cp(seedDataDir, dataDir, { recursive: true });
  await fs.copyFile(
    path.join(dataDir, "character.example.json"),
    path.join(dataDir, "character.json")
  );
  await fs.copyFile(
    path.join(dataDir, "build-target.example.json"),
    path.join(dataDir, "build-target.json")
  );

  const { app, mcpEndpoint } = createServerApp({
    dataDir,
    mcpPathPrefix: options?.mcpPathPrefix ?? "",
    ingestApiKey: options?.ingestApiKey ?? "secret-local-ingest-key",
    syncFetchImpl: options?.syncFetchImpl,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const entry: RunningServer = {
    baseUrl,
    mcpUrl: `${baseUrl}${mcpEndpoint}`,
    server,
    dataDir,
  };
  activeServers.push(entry);
  return entry;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const entry = activeServers.pop()!;
    await new Promise<void>((resolve) => entry.server.close(() => resolve()));
    await fs.rm(entry.dataDir, { recursive: true, force: true });
  }
});

async function sendMcpJsonRpc(
  mcpUrl: string,
  payload: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    // Extract first JSON-RPC data line from SSE frame
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    const lastJson = dataLines[dataLines.length - 1] ?? "{}";
    return { status: res.status, body: JSON.parse(lastJson) as Record<string, unknown> };
  }

  return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
}

function parseToolJsonText(rpcBody: Record<string, unknown>): Record<string, unknown> {
  const result = rpcBody.result as { content?: Array<{ text?: string }>; isError?: boolean };
  expect(result?.isError).not.toBe(true);
  const text = result?.content?.[0]?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

describe("Streamable HTTP MCP server & local ingest API", () => {
  it("supports /health, MCP_PATH_PREFIX, initialize, tools/list, and all 6 MCP tools over Streamable HTTP", async () => {
    const mockSyncFetch: FetchLike = async (input) => {
      const url = input.toString();
      if (url.includes("news.blizzard.com")) {
        return new Response(
          `<rss><channel><item><title>Diablo IV Patch Notes 9.2.0</title><link>https://news.blizzard.com/en-us/diablo4/9-2-0</link><pubDate>Sat, 05 Dec 2026 12:00:00 GMT</pubDate><description>Hotfix 9.2.0</description></item></channel></rss>`,
          { status: 200 }
        );
      }
      if (url.includes("9-2-0")) {
        return new Response(
          `<h2>Sorcerer</h2><ul><li>Teleport: Reduced cooldown jitter during high attack speed windows.</li></ul>`,
          { status: 200 }
        );
      }
      if (url.includes("d4guides.gg")) {
        return new Response(`<h2>Summary</h2><ul><li>Boss hoard drop stability improved.</li></ul>`, {
          status: 200,
        });
      }
      if (url.includes("wowhead.com")) {
        return new Response(
          `<rss><channel><item><title>Diablo 4 Undocumented Stealth Change to Mephisto Crux Drops</title><link>https://www.wowhead.com/diablo-4/news/crux-stealth</link><pubDate>Sat, 05 Dec 2026 15:00:00 GMT</pubDate><description>Community tested stealth increase to Crux drop rates.</description></item></channel></rss>`,
          { status: 200 }
        );
      }
      if (url.includes("news.google.com")) {
        return new Response(`<rss><channel></channel></rss>`, { status: 200 });
      }
      if (url.includes("d4guides.gg/en/news")) {
        return new Response(`<html><body></body></html>`, { status: 200 });
      }
      if (url.includes("commits?per_page=5")) {
        return new Response(
          JSON.stringify([
            {
              sha: "11223344556677889900",
              commit: { message: "Patch 9.2.0 (9.2.0.60900)", committer: { date: "2026-12-05T14:00:00Z" } },
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const srv = await startTestServer({
      mcpPathPrefix: "/my-secret-token",
      syncFetchImpl: mockSyncFetch,
    });

    // Health check works locally on /health and externally on prefixed /health
    const healthRes = await fetch(`${srv.baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.status).toBe("ok");
    expect(healthJson.activeSeason).toBe("season-16");

    // External tunnel probes to root /health must return 404 when MCP_PATH_PREFIX is set
    const externalHealthRes = await fetch(`${srv.baseUrl}/health`, {
      headers: { "Tailscale-Funnel-Request": "?1" },
    });
    expect(externalHealthRes.status).toBe(404);

    const prefixedExternalHealthRes = await fetch(`${srv.baseUrl}/my-secret-token/health`, {
      headers: { "Tailscale-Funnel-Request": "?1" },
    });
    expect(prefixedExternalHealthRes.status).toBe(200);

    // Unprefixed /mcp must be 404 when MCP_PATH_PREFIX is configured
    const bareMcpRes = await fetch(`${srv.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(bareMcpRes.status).toBe(404);

    // 1. initialize
    const initResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest-client", version: "1.0.0" },
      },
    });
    expect(initResp.status).toBe(200);
    expect((initResp.body.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe(
      "diablo4-mcp"
    );

    // 2. tools/list
    const listResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    expect(listResp.status).toBe(200);
    const tools = (
      listResp.body.result as { tools: Array<{ name: string; annotations?: Record<string, unknown> }> }
    ).tools;
    const toolNames = tools.map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "get_farming_plan",
        "get_character_state",
        "update_character_state",
        "get_farm_reference",
        "get_season_changelog",
        "sync_season_data",
        "compare_gear",
        "manage_characters",
      ])
    );
    expect(tools.find((t) => t.name === "get_farming_plan")?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "compare_gear")?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "update_character_state")?.annotations?.idempotentHint).toBe(
      true
    );

    // 3. Call get_farming_plan
    const planResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_farming_plan", arguments: { focus: "all", timeBudgetMinutes: 45 } },
    });
    const plan = parseToolJsonText(planResp.body);
    expect((plan.rankedPlan as unknown[]).length).toBeGreaterThan(0);
    expect((plan.bossLootPicks as unknown[]).length).toBeGreaterThan(0);

    // 4. Call get_character_state
    const stateResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_character_state", arguments: { section: "gaps" } },
    });
    const state = parseToolJsonText(stateResp.body);
    expect((state.gaps as { gearGaps: unknown[] }).gearGaps.length).toBeGreaterThan(0);

    // 5. Call update_character_state
    const updateResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "update_character_state",
        arguments: {
          characterPatch: {
            meta: { comfortableBossTormentTier: 3 },
            inventoryDeltas: { superiorLairKeys: -2 },
            gear: {
              amulet: {
                name: "Fractured Winterglass",
                rarity: "Unique",
                itemPower: 800,
                greaterAffixes: ["+4 to Conjuration Mastery"],
                affixes: ["+4 to Conjuration Mastery", "+11.0% Cooldown Reduction"],
                masterworkLevel: 8,
                lockedForNow: true,
              },
            },
          },
        },
      },
    });
    const updated = parseToolJsonText(updateResp.body);
    expect(updated.status).toBe("updated");
    expect(
      (updated.character as { inventory: Record<string, number> }).inventory.superiorLairKeys
    ).toBe(4);
    expect(
      (updated.character as { gear: { amulet: { name: string } } }).gear.amulet.name
    ).toBe("Fractured Winterglass");

    // 5b. Verify clearing seasonalModifiers via { key: null }, null, and item swap
    const clearModResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 51,
      method: "tools/call",
      params: {
        name: "update_character_state",
        arguments: {
          characterPatch: {
            gear: {
              chest: { seasonalModifiers: { horadricSet: null } },
              ring1: { name: "Storm Splitter's Enlacing Loop", rarity: "Legendary", itemPower: 850 },
            },
          },
        },
      },
    });
    const cleared = parseToolJsonText(clearModResp.body);
    const clearedGear = (
      cleared.character as {
        gear: {
          chest: { seasonalModifiers: Record<string, unknown> };
          ring1: { name: string; seasonalModifiers: Record<string, unknown> };
        };
      }
    ).gear;
    expect(clearedGear.chest.seasonalModifiers).toEqual({});
    expect(clearedGear.ring1.name).toBe("Storm Splitter's Enlacing Loop");
    expect(clearedGear.ring1.seasonalModifiers).toEqual({});

    // 6. Call get_farm_reference
    const refResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "get_farm_reference", arguments: { query: "Belial" } },
    });
    const ref = parseToolJsonText(refResp.body);
    const matchedBossNames = (ref.bossLootTables as Array<{ bossName: string }>).map(
      (b) => b.bossName
    );
    expect(matchedBossNames).toContain("Belial, Lord of Lies");
    expect(matchedBossNames.length).toBeGreaterThanOrEqual(1);

    // 7. Call sync_season_data (also testing recording an undocumented community change)
    const syncResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "sync_season_data",
        arguments: {
          recordUndocumentedChange: {
            title: "Stealth Nerf to Twin Reapers Respawn Timer",
            summary: "Community players confirmed Twin Reapers respawn now takes 90s instead of 60s.",
            verificationStatus: "community_verified",
          },
        },
      },
    });
    const syncData = parseToolJsonText(syncResp.body);
    expect(syncData.activeVersion).toBe("9.2.0");

    // 8. Call get_season_changelog (verifying clear official vs community_undocumented grouping)
    const changelogResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "get_season_changelog",
        arguments: { sincePatch: "9.2.0", class: "Sorcerer" },
      },
    });
    const changelog = parseToolJsonText(changelogResp.body);
    expect(changelog.activeVersion).toBe("9.2.0");
    const grouped = changelog.grouped as {
      officialPatchNotes: unknown[];
      datamined: unknown[];
      communityUndocumented: unknown[];
    };
    expect(grouped.officialPatchNotes.length).toBeGreaterThanOrEqual(1);
    expect(grouped.communityUndocumented.length).toBeGreaterThanOrEqual(2);

    // Filter specifically for community_undocumented only
    const undocOnlyResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "get_season_changelog",
        arguments: { sourceType: "community_undocumented" },
      },
    });
    const undocOnly = parseToolJsonText(undocOnlyResp.body);
    expect(
      (undocOnly.entries as Array<{ sourceType: string }>).every(
        (e) => e.sourceType === "community_undocumented"
      )
    ).toBe(true);
  });

  it("enforces localhost-only and INGEST_API_KEY protection on /api/ingest/*", async () => {
    const srv = await startTestServer({ ingestApiKey: "my-local-key" });

    // Missing API key -> 401
    const unauthRes = await fetch(`${srv.baseUrl}/api/ingest/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meta: { tormentTier: 4 } }),
    });
    expect(unauthRes.status).toBe(401);

    // Reverse proxy / Tailscale Funnel headers -> 403
    const proxiedRes = await fetch(`${srv.baseUrl}/api/ingest/state`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Api-Key": "my-local-key",
        "CF-Connecting-IP": "203.0.113.42",
      },
      body: JSON.stringify({ meta: { tormentTier: 4 } }),
    });
    expect(proxiedRes.status).toBe(403);

    const tailscaleFunnelRes = await fetch(`${srv.baseUrl}/api/ingest/state`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Api-Key": "my-local-key",
        "Tailscale-Funnel-Request": "?1",
      },
      body: JSON.stringify({ meta: { tormentTier: 4 } }),
    });
    expect(tailscaleFunnelRes.status).toBe(403);

    // Valid direct localhost request with correct API key -> 200
    const okItemRes = await fetch(`${srv.baseUrl}/api/ingest/item`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Api-Key": "my-local-key",
      },
      body: JSON.stringify({
        kind: "gear_tooltip",
        slot: "helm",
        item: {
          name: "Harlequin Crest",
          rarity: "Mythic",
          itemPower: 800,
          maxItemPowerForTier: 800,
          greaterAffixes: ["+20% Cooldown Reduction"],
          affixes: ["+4 to All Skills", "+20% Cooldown Reduction", "+1500 Maximum Life"],
          masterworkLevel: 8,
          seasonalModifiers: {},
          lockedForNow: true,
        },
      }),
    });
    expect(okItemRes.status).toBe(200);
    const okJson = (await okItemRes.json()) as { item: { name: string } };
    expect(okJson.item.name).toBe("Harlequin Crest");

    // Compare endpoint: rejects external proxy (403) and accepts valid localhost compare without mutating equipped gear
    const proxiedCompare = await fetch(`${srv.baseUrl}/api/ingest/compare`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Api-Key": "my-local-key",
        "Tailscale-Funnel-Request": "?1",
      },
      body: JSON.stringify({
        kind: "gear_compare",
        slot: "amulet",
        candidateItem: {
          name: "Fractured Winterglass",
          rarity: "Unique",
          itemPower: 800,
          maxItemPowerForTier: 800,
          greaterAffixes: ["+4 to Conjuration Mastery"],
          affixes: ["+4 to Conjuration Mastery", "+11.0% Cooldown Reduction"],
          masterworkLevel: 0,
          seasonalModifiers: {},
          lockedForNow: false,
        },
      }),
    });
    expect(proxiedCompare.status).toBe(403);

    const okCompareRes = await fetch(`${srv.baseUrl}/api/ingest/compare`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Api-Key": "my-local-key",
      },
      body: JSON.stringify({
        kind: "gear_compare",
        slot: "amulet",
        candidateItem: {
          name: "Fractured Winterglass",
          rarity: "Unique",
          itemPower: 800,
          maxItemPowerForTier: 800,
          greaterAffixes: ["+4 to Conjuration Mastery"],
          affixes: ["+4 to Conjuration Mastery", "+11.0% Cooldown Reduction"],
          masterworkLevel: 0,
          seasonalModifiers: {},
          lockedForNow: false,
        },
        notes: "Dropped from Belial",
      }),
    });
    expect(okCompareRes.status).toBe(200);
    const compareJson = (await okCompareRes.json()) as {
      comparison: { verdict: string; candidate: { name: string } };
    };
    expect(compareJson.comparison.verdict).toBe("upgrade");
    expect(compareJson.comparison.candidate.name).toBe("Fractured Winterglass");

    // Verify MCP compare_gear() reads the queued side-by-side comparison AND equipped amulet was NOT overwritten
    const mcpCompareResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 90,
      method: "tools/call",
      params: { name: "compare_gear", arguments: {} },
    });
    const mcpCompare = parseToolJsonText(mcpCompareResp.body);
    expect((mcpCompare.comparison as { verdict: string }).verdict).toBe("upgrade");
    expect(
      (mcpCompare.comparison as { equipped: { name: string } }).equipped.name
    ).toBe("Arcane Pendant of Precision");

    const charAfterCompare = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 91,
      method: "tools/call",
      params: { name: "get_character_state", arguments: { section: "gear" } },
    });
    const charGear = (parseToolJsonText(charAfterCompare.body).gear as {
      amulet: { name: string };
    });
    expect(charGear.amulet.name).toBe("Arcane Pendant of Precision");

    // Multi-character flow via manage_characters + ingest routing to newly active alt
    const createAltResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 92,
      method: "tools/call",
      params: {
        name: "manage_characters",
        arguments: {
          action: "create",
          profileId: "vex",
          name: "Vex",
          class: "Necromancer",
          buildName: "Blood Wave Necromancer",
          tormentTier: 4,
          activate: true,
        },
      },
    });
    const createdAlt = parseToolJsonText(createAltResp.body);
    expect(createdAlt.status).toBe("created");
    expect(createdAlt.profileId).toBe("vex");

    // Ingesting an item now routes automatically to active profile "vex" without touching "default"
    const altIngestRes = await fetch(`${srv.baseUrl}/api/ingest/item`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Api-Key": "my-local-key",
      },
      body: JSON.stringify({
        kind: "gear_tooltip",
        slot: "pants",
        item: {
          name: "Kessime's Legacy",
          rarity: "Unique",
          itemPower: 800,
          maxItemPowerForTier: 800,
          greaterAffixes: ["+180% Ultimate Damage"],
          affixes: ["+180% Ultimate Damage", "+14% Damage Reduction while Fortified"],
          masterworkLevel: 8,
          seasonalModifiers: {},
          lockedForNow: false,
        },
      }),
    });
    expect(altIngestRes.status).toBe(200);
    const altIngestJson = (await altIngestRes.json()) as { profileId: string };
    expect(altIngestJson.profileId).toBe("vex");

    // List profiles shows both "default" (inactive) and "vex" (active)
    const listProfResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 93,
      method: "tools/call",
      params: { name: "manage_characters", arguments: { action: "list" } },
    });
    const listProf = parseToolJsonText(listProfResp.body);
    expect(listProf.activeProfile).toBe("vex");
    expect(listProf.totalProfiles).toBe(2);

    // Switch back to default by name ("Aurelia") and confirm default pants are still Tibault's Will
    const switchResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 94,
      method: "tools/call",
      params: {
        name: "manage_characters",
        arguments: { action: "switch", profileId: "Aurelia" },
      },
    });
    expect(parseToolJsonText(switchResp.body).activeProfile).toBe("default");

    const defStateResp = await sendMcpJsonRpc(srv.mcpUrl, {
      jsonrpc: "2.0",
      id: 95,
      method: "tools/call",
      params: { name: "get_character_state", arguments: { section: "gear" } },
    });
    const defGear = parseToolJsonText(defStateResp.body).gear as { pants: { name: string } };
    expect(defGear.pants.name).toBe("Tibault's Will");
  });
});
