import fs from "node:fs/promises";
import path from "node:path";
import { IngestPayload, IngestPayloadSchema } from "@d4-mcp/shared";

export type VisionFetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export type VisionProvider = "gemini" | "openai" | "anthropic" | "ollama" | "custom";

export interface VisionClientOptions {
  provider?: VisionProvider | "auto";
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  fetchImpl?: VisionFetchLike;
}

export interface ResolvedVisionConfig {
  provider: VisionProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
}

const DEFAULT_MODELS: Record<VisionProvider, string> = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  ollama: "qwen2.5vl:7b",
  custom: "gpt-4.1-mini",
};

const DEFAULT_BASE_URLS: Record<VisionProvider, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  ollama: "http://localhost:11434/v1",
  custom: "https://api.openai.com/v1",
};

const VISION_SYSTEM_PROMPT = `You are a Diablo 4 UI parser. Inspect the screenshot and return ONLY valid JSON matching exactly one of these FIVE schemas (no prose, no extra keys).

IMPORTANT RULE FOR COMPARISONS:
- If TWO gear tooltips are shown side-by-side (e.g., an item labeled "Equipped" next to a second/new candidate item in inventory or stash), you MUST use schema #2 ("kind": "gear_compare") with "equippedItem" set to the Equipped tooltip and "candidateItem" set to the other item being compared.
- Only use schema #1 ("kind": "gear_tooltip") when a SINGLE gear tooltip is shown.

1. Single Gear Tooltip ("kind": "gear_tooltip"):
{
  "kind": "gear_tooltip",
  "slot": "helm" | "chest" | "gloves" | "pants" | "boots" | "amulet" | "ring1" | "ring2" | "weapon" | "offhand",
  "item": {
    "name": "string",
    "rarity": "Legendary" | "Unique" | "Mythic" | "Seasonal",
    "itemPower": 850,
    "maxItemPowerForTier": 900,
    "greaterAffixes": ["affix marked with star icon"],
    "affixes": ["all item affixes"],
    "aspect": "optional aspect name or text",
    "masterworkLevel": 0,
    "seasonalModifiers": { "optionalKey": "optionalValue" },
    "lockedForNow": false
  }
}

2. Side-by-Side Gear Comparison ("kind": "gear_compare"):
{
  "kind": "gear_compare",
  "slot": "helm" | "chest" | "gloves" | "pants" | "boots" | "amulet" | "ring1" | "ring2" | "weapon" | "offhand",
  "equippedItem": {
    "name": "equipped item name",
    "rarity": "Legendary" | "Unique" | "Mythic" | "Seasonal",
    "itemPower": 850,
    "maxItemPowerForTier": 900,
    "greaterAffixes": [],
    "affixes": [],
    "aspect": "optional",
    "masterworkLevel": 0,
    "seasonalModifiers": {},
    "lockedForNow": false
  },
  "candidateItem": {
    "name": "new candidate item name",
    "rarity": "Legendary" | "Unique" | "Mythic" | "Seasonal",
    "itemPower": 900,
    "maxItemPowerForTier": 900,
    "greaterAffixes": [],
    "affixes": [],
    "aspect": "optional",
    "masterworkLevel": 0,
    "seasonalModifiers": {},
    "lockedForNow": false
  },
  "notes": "optional short note on green/red stat deltas visible in tooltip"
}

3. Seasonal Socketed Item ("kind": "seasonal_item"):
{
  "kind": "seasonal_item",
  "systemName": "optional seasonal system name",
  "item": {
    "id": "kebab-case-unique-id",
    "containerId": "container-id",
    "name": "string",
    "rarity": "Legendary" | "Unique" | "Mythic" | "Seasonal",
    "tier": 2,
    "setTag": "optional set name",
    "affixes": ["affix strings"],
    "modifiers": {},
    "lockedForNow": false
  }
}

4. Character Stat Sheet ("kind": "stat_sheet"):
{
  "kind": "stat_sheet",
  "meta": { "name": "optional", "class": "optional", "tormentTier": 3, "paragonLevel": 200, "gold": 50000000 },
  "stats": {
    "armor": 1000,
    "resistances": { "fire": 70, "cold": 70, "lightning": 70, "poison": 70, "shadow": 70 },
    "critChance": 55,
    "critDamage": 1500,
    "attackSpeed": 40,
    "cooldownReduction": 45,
    "resourceStats": {},
    "extra": {}
  }
}

5. Boss Keys / Materials / Tributes Inventory ("kind": "inventory_keys"):
{
  "kind": "inventory_keys",
  "mode": "replace_keys",
  "inventory": {
    "regularLairKeys": 20,
    "greaterLairKeys": 10
  }
}`;

function inferMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  return "image/png";
}

function nonEmpty(...values: Array<string | undefined>): string {
  for (const v of values) {
    const trimmed = v?.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

export function resolveVisionConfig(
  options?: VisionClientOptions,
  env: Record<string, string | undefined> = process.env
): ResolvedVisionConfig {
  const requested = nonEmpty(options?.provider, env.VISION_PROVIDER, "auto").toLowerCase();

  let provider: VisionProvider;
  if (
    requested === "gemini" ||
    requested === "openai" ||
    requested === "anthropic" ||
    requested === "ollama" ||
    requested === "custom"
  ) {
    provider = requested;
  } else {
    // Auto-detect based on configured API key or base URL
    if (env.GEMINI_API_KEY?.trim()) {
      provider = "gemini";
    } else if (env.OPENAI_API_KEY?.trim()) {
      provider = "openai";
    } else if (env.ANTHROPIC_API_KEY?.trim()) {
      provider = "anthropic";
    } else if (nonEmpty(options?.baseUrl, env.VISION_API_BASE_URL)) {
      provider = "custom";
    } else {
      throw new Error(
        "No vision API provider configured. Set GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in .env (or set VISION_PROVIDER=custom with VISION_API_BASE_URL)."
      );
    }
  }

  const providerSpecificKey =
    provider === "gemini"
      ? env.GEMINI_API_KEY
      : provider === "openai"
        ? env.OPENAI_API_KEY
        : provider === "anthropic"
          ? env.ANTHROPIC_API_KEY
          : provider === "ollama"
            ? "ollama"
            : undefined;

  const apiKey = nonEmpty(options?.apiKey, env.VISION_API_KEY, providerSpecificKey);

  if (!apiKey && provider !== "ollama") {
    const expectedVar =
      provider === "gemini"
        ? "GEMINI_API_KEY"
        : provider === "openai"
          ? "OPENAI_API_KEY"
          : provider === "anthropic"
            ? "ANTHROPIC_API_KEY"
            : "VISION_API_KEY";
    throw new Error(
      `Missing API key for vision provider "${provider}". Set ${expectedVar} or VISION_API_KEY in .env.`
    );
  }

  const baseUrl = nonEmpty(
    options?.baseUrl,
    env.VISION_API_BASE_URL,
    DEFAULT_BASE_URLS[provider]
  ).replace(/\/+$/, "");

  const model = nonEmpty(options?.model, env.VISION_MODEL, DEFAULT_MODELS[provider]);

  return {
    provider,
    baseUrl,
    model,
    apiKey: apiKey || "ollama",
  };
}

export function extractJsonFromModelOutput(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as unknown;
    }
    throw new Error(`Vision model did not return valid JSON: ${trimmed.slice(0, 200)}`);
  }
}

async function callGeminiVision(
  config: ResolvedVisionConfig,
  base64Image: string,
  mimeType: string,
  fetchFn: VisionFetchLike
): Promise<string> {
  const url = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`;
  const response = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: VISION_SYSTEM_PROMPT }],
      },
      contents: [
        {
          role: "user",
          parts: [
            { text: "Extract the Diablo 4 screenshot data into the strict JSON schema." },
            {
              inlineData: {
                mimeType,
                data: base64Image,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Gemini Vision API error (HTTP ${response.status}): ${errText.slice(0, 300)}`);
  }

  const body = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("\n");
}

async function callAnthropicVision(
  config: ResolvedVisionConfig,
  base64Image: string,
  mimeType: string,
  fetchFn: VisionFetchLike
): Promise<string> {
  const url = config.baseUrl.endsWith("/v1")
    ? `${config.baseUrl}/messages`
    : `${config.baseUrl}/v1/messages`;
  const response = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 1024,
      temperature: 0,
      system: VISION_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: mimeType,
                data: base64Image,
              },
            },
            {
              type: "text",
              text: "Extract the Diablo 4 screenshot data into the strict JSON schema.",
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Anthropic Vision API error (HTTP ${response.status}): ${errText.slice(0, 300)}`
    );
  }

  const body = (await response.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  return (body.content ?? [])
    .filter((block) => block.type === "text" || typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("\n");
}

async function callOpenAiCompatibleVision(
  config: ResolvedVisionConfig,
  base64Image: string,
  mimeType: string,
  fetchFn: VisionFetchLike
): Promise<string> {
  const dataUrl = `data:${mimeType};base64,${base64Image}`;
  const response = await fetchFn(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: VISION_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Extract the Diablo 4 screenshot data into the strict JSON schema.",
            },
            {
              type: "image_url",
              image_url: { url: dataUrl },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Vision API error (HTTP ${response.status}): ${errText.slice(0, 300)}`
    );
  }

  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const messageContent = body.choices?.[0]?.message?.content;
  return Array.isArray(messageContent)
    ? messageContent.map((part) => part.text ?? "").join("\n")
    : (messageContent ?? "");
}

export async function parseScreenshotWithVision(
  imagePath: string,
  options?: VisionClientOptions
): Promise<IngestPayload> {
  const fetchFn: VisionFetchLike = options?.fetchImpl ?? fetch;
  const config = resolveVisionConfig(options);

  const imageBuffer = await fs.readFile(imagePath);
  const mimeType = inferMimeType(imagePath);
  const base64Image = imageBuffer.toString("base64");

  let rawText: string;
  if (config.provider === "gemini") {
    rawText = await callGeminiVision(config, base64Image, mimeType, fetchFn);
  } else if (config.provider === "anthropic") {
    rawText = await callAnthropicVision(config, base64Image, mimeType, fetchFn);
  } else {
    rawText = await callOpenAiCompatibleVision(config, base64Image, mimeType, fetchFn);
  }

  if (!rawText.trim()) {
    throw new Error(`Vision API (${config.provider}) returned an empty message.`);
  }

  const parsedJson = extractJsonFromModelOutput(rawText);
  return IngestPayloadSchema.parse(parsedJson);
}
