import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DataStore } from "@d4-mcp/shared";
import {
  importBuildTargetFromFile,
  ingestScreenshotFile,
  parseScreenshotWithVision,
  resolveVisionConfig,
  VisionFetchLike,
} from "@d4-mcp/local-ingest";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const seedDataDir = path.join(rootDir, "data");

const tempDirs: string[] = [];

async function makeTempWorkspace(): Promise<{
  root: string;
  inboxDir: string;
  dataDir: string;
  imagePath: string;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "d4-mcp-ingest-"));
  tempDirs.push(root);
  const inboxDir = path.join(root, "inbox");
  const dataDir = path.join(root, "data");
  await fs.mkdir(path.join(inboxDir, "screenshots"), { recursive: true });
  await fs.cp(seedDataDir, dataDir, { recursive: true });

  const imagePath = path.join(inboxDir, "screenshots", "amulet_drop.png");
  const pngHeader = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489",
    "hex"
  );
  await fs.writeFile(imagePath, pngHeader);

  return { root, inboxDir, dataDir, imagePath };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function mockOpenAiResponse(content: string): VisionFetchLike {
  return async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
}

describe("Local vision ingest & build importer", () => {
  it("auto-detects Gemini, OpenAI, and Anthropic providers from API keys even when blank override env vars exist", () => {
    const gemini = resolveVisionConfig(undefined, {
      VISION_PROVIDER: "auto",
      GEMINI_API_KEY: "gem-key",
      VISION_API_KEY: "",
      VISION_MODEL: "",
      VISION_API_BASE_URL: "",
    });
    expect(gemini.provider).toBe("gemini");
    expect(gemini.model).toBe("gemini-3.5-flash-lite");
    expect(gemini.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta");
    expect(gemini.apiKey).toBe("gem-key");

    const openai = resolveVisionConfig(undefined, { OPENAI_API_KEY: "sk-key" });
    expect(openai.provider).toBe("openai");
    expect(openai.model).toBe("gpt-4.1-mini");

    const anthropic = resolveVisionConfig(undefined, { ANTHROPIC_API_KEY: "ant-key" });
    expect(anthropic.provider).toBe("anthropic");
    expect(anthropic.model).toBe("claude-sonnet-4-5");

    expect(() => resolveVisionConfig(undefined, {})).toThrow(/GEMINI_API_KEY/);
  });

  it("parses screenshots via native Gemini Vision API", async () => {
    const { imagePath } = await makeTempWorkspace();
    let calledUrl = "";
    let apiKeyHeader = "";

    const payload = await parseScreenshotWithVision(imagePath, {
      provider: "gemini",
      apiKey: "test-gemini-key",
      model: "gemini-3.5-flash-lite",
      fetchImpl: async (input, init) => {
        calledUrl = input.toString();
        apiKeyHeader = (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        kind: "gear_tooltip",
                        slot: "amulet",
                        item: {
                          name: "Fractured Winterglass",
                          rarity: "Unique",
                          itemPower: 800,
                          maxItemPowerForTier: 800,
                          greaterAffixes: ["+4 to Conjuration Mastery"],
                          affixes: ["+4 to Conjuration Mastery", "+11.5% Cooldown Reduction"],
                          masterworkLevel: 4,
                          seasonalModifiers: {},
                          lockedForNow: false,
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    expect(calledUrl).toContain("/models/gemini-3.5-flash-lite:generateContent");
    expect(apiKeyHeader).toBe("test-gemini-key");
    expect(payload.kind).toBe("gear_tooltip");
    if (payload.kind === "gear_tooltip") {
      expect(payload.slot).toBe("amulet");
      expect(payload.item.name).toBe("Fractured Winterglass");
    }
  });

  it("parses screenshots via native Anthropic Vision API", async () => {
    const { imagePath } = await makeTempWorkspace();
    let calledUrl = "";
    let apiKeyHeader = "";

    const payload = await parseScreenshotWithVision(imagePath, {
      provider: "anthropic",
      apiKey: "test-anthropic-key",
      fetchImpl: async (input, init) => {
        calledUrl = input.toString();
        apiKeyHeader = (init?.headers as Record<string, string>)["x-api-key"] ?? "";
        return new Response(
          JSON.stringify({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  kind: "stat_sheet",
                  meta: { tormentTier: 4, paragonLevel: 240 },
                  stats: { armor: 1050, critChance: 68.5 },
                }),
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    expect(calledUrl).toBe("https://api.anthropic.com/v1/messages");
    expect(apiKeyHeader).toBe("test-anthropic-key");
    expect(payload.kind).toBe("stat_sheet");
    if (payload.kind === "stat_sheet") {
      expect(payload.meta?.tormentTier).toBe(4);
      expect(payload.stats?.armor).toBe(1050);
    }
  });

  it("parses markdown-fenced gear tooltip JSON via OpenAI Vision API", async () => {
    const { imagePath } = await makeTempWorkspace();

    const payload = await parseScreenshotWithVision(imagePath, {
      provider: "openai",
      apiKey: "test-openai-key",
      fetchImpl: mockOpenAiResponse(`\`\`\`json
{
  "kind": "gear_tooltip",
  "slot": "amulet",
  "item": {
    "name": "Fractured Winterglass",
    "rarity": "Unique",
    "itemPower": 800,
    "maxItemPowerForTier": 800,
    "greaterAffixes": ["+4 to Conjuration Mastery"],
    "affixes": ["+4 to Conjuration Mastery", "+11.5% Cooldown Reduction"],
    "masterworkLevel": 4,
    "seasonalModifiers": {},
    "lockedForNow": false
  }
}
\`\`\``),
    });

    expect(payload.kind).toBe("gear_tooltip");
    if (payload.kind === "gear_tooltip") {
      expect(payload.slot).toBe("amulet");
      expect(payload.item.greaterAffixes).toContain("+4 to Conjuration Mastery");
    }
  });

  it("rejects schema-invalid payloads and quarantines failed screenshots with error metadata", async () => {
    const { imagePath, inboxDir } = await makeTempWorkspace();

    await expect(
      ingestScreenshotFile(imagePath, {
        provider: "openai",
        apiKey: "test-openai-key",
        inboxDir,
        quarantineOnError: true,
        fetchImpl: mockOpenAiResponse(
          JSON.stringify({
            kind: "gear_tooltip",
            slot: "not-a-valid-slot",
            item: { name: "Broken Item", rarity: "Bogus", itemPower: -10 },
          })
        ),
      })
    ).rejects.toThrow();

    const failedFiles = await fs.readdir(path.join(inboxDir, "failed"));
    expect(failedFiles.some((f) => f.endsWith("amulet_drop.png"))).toBe(true);
    expect(failedFiles.some((f) => f.endsWith(".error.json"))).toBe(true);
  });

  it("pushes valid vision payloads to the local ingest endpoint and archives screenshots to processed/", async () => {
    const { imagePath, inboxDir } = await makeTempWorkspace();
    let pushedEndpoint = "";
    let pushedKey = "";

    const result = await ingestScreenshotFile(imagePath, {
      provider: "openai",
      apiKey: "test-openai-key",
      inboxDir,
      mcpIngestUrl: "http://127.0.0.1:9999",
      ingestApiKey: "test-local-key",
      fetchImpl: mockOpenAiResponse(
        JSON.stringify({
          kind: "inventory_keys",
          mode: "replace_keys",
          inventory: {
            regularLairKeys: 40,
            superiorLairKeys: 10,
          },
        })
      ),
      ingestFetchImpl: async (url, init) => {
        pushedEndpoint = url.toString();
        pushedKey = (init?.headers as Record<string, string>)["X-Ingest-Api-Key"] ?? "";
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    expect(result.status).toBe("ok");
    expect(pushedEndpoint).toBe("http://127.0.0.1:9999/api/ingest/state");
    expect(pushedKey).toBe("test-local-key");

    const processedFiles = await fs.readdir(path.join(inboxDir, "processed"));
    expect(processedFiles.some((f) => f.endsWith("amulet_drop.png"))).toBe(true);
  });

  it("routes side-by-side gear_compare screenshots to /api/ingest/compare without overwriting equipped gear", async () => {
    const { imagePath, inboxDir } = await makeTempWorkspace();
    let pushedEndpoint = "";

    const result = await ingestScreenshotFile(imagePath, {
      provider: "openai",
      apiKey: "test-openai-key",
      inboxDir,
      mcpIngestUrl: "http://127.0.0.1:9999",
      ingestApiKey: "test-local-key",
      fetchImpl: mockOpenAiResponse(
        JSON.stringify({
          kind: "gear_compare",
          slot: "amulet",
          equippedItem: {
            name: "Arcane Pendant of Precision",
            rarity: "Legendary",
            itemPower: 750,
            maxItemPowerForTier: 800,
            greaterAffixes: [],
            affixes: ["+8.5% Cooldown Reduction"],
            masterworkLevel: 4,
            seasonalModifiers: {},
            lockedForNow: false,
          },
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
          notes: "Side-by-side tooltip comparison",
        })
      ),
      ingestFetchImpl: async (url) => {
        pushedEndpoint = url.toString();
        return new Response(
          JSON.stringify({ status: "ok", kind: "gear_compare", comparison: { verdict: "upgrade" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    expect(result.status).toBe("ok");
    expect(result.payload.kind).toBe("gear_compare");
    expect(pushedEndpoint).toBe("http://127.0.0.1:9999/api/ingest/compare");
  });

  it("imports a Markdown build checklist into build-target.json", async () => {
    const { root, dataDir } = await makeTempWorkspace();
    const store = new DataStore(dataDir);
    const mdPath = path.join(root, "build.md");

    await fs.writeFile(
      mdPath,
      `# Frost Orb Endgame Sorcerer
Class: Sorcerer
Priority: amulet, helm, weapon

## Slots
- **amulet**: Fractured Winterglass | rarity: Unique | ip: 800 | affixes: Conjuration Mastery, Cooldown Reduction | ga: Conjuration Mastery | mw: 12 | priority: 1
- **helm**: Harlequin Crest | rarity: Mythic | ip: 800 | affixes: Cooldown Reduction, Maximum Life | mw: 12 | priority: 1

## Seasonal Goals
- Complete 3-piece Tal Rasha set | set: Tal Rasha's Threefold Way | count: 3 | tier: 3 | priority: 2

## Stat Targets
- armor: 1000
- resistancesMin: 70
- cooldownReduction: 55

## Notes
- Push Torment 4 once CDR exceeds 55%.
`,
      "utf8"
    );

    const saved = await importBuildTargetFromFile(store, mdPath);
    expect(saved.buildName).toBe("Frost Orb Endgame Sorcerer");
    expect(saved.slots.amulet?.name).toBe("Fractured Winterglass");
    expect(saved.slots.helm?.rarity).toBe("Mythic");
    expect(saved.seasonalGoals[0]?.setTag).toBe("Tal Rasha's Threefold Way");
    expect(saved.statTargets.cooldownReduction).toBe(55);
  });
});
