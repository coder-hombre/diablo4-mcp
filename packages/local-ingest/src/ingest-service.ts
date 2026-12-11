import fs from "node:fs/promises";
import path from "node:path";
import { IngestPayload, resolveWorkspacePath } from "@d4-mcp/shared";
import {
  parseScreenshotWithVision,
  VisionClientOptions,
  VisionFetchLike,
} from "./vision-client.js";

export interface IngestFileOptions extends VisionClientOptions {
  mcpIngestUrl?: string;
  ingestApiKey?: string;
  inboxDir?: string;
  archiveOnSuccess?: boolean;
  quarantineOnError?: boolean;
  ingestFetchImpl?: VisionFetchLike;
}

export interface IngestFileResult {
  status: "ok";
  imagePath: string;
  archivedTo?: string;
  endpoint: string;
  payload: IngestPayload;
  serverResponse: unknown;
}

function timestampPrefix(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function moveFileSafely(src: string, dest: string): Promise<void> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.rename(src, dest);
  } catch {
    await fs.copyFile(src, dest);
    await fs.unlink(src);
  }
}

export async function pushIngestPayload(
  payload: IngestPayload,
  options?: {
    mcpIngestUrl?: string;
    ingestApiKey?: string;
    fetchImpl?: VisionFetchLike;
  }
): Promise<{ endpoint: string; serverResponse: unknown }> {
  const fetchFn: VisionFetchLike = options?.fetchImpl ?? fetch;
  const baseUrl = (
    options?.mcpIngestUrl ??
    process.env.MCP_INGEST_URL ??
    "http://127.0.0.1:8787"
  ).replace(/\/+$/, "");
  const apiKey = options?.ingestApiKey ?? process.env.INGEST_API_KEY ?? "";

  const endpoint =
    payload.kind === "gear_compare"
      ? `${baseUrl}/api/ingest/compare`
      : payload.kind === "gear_tooltip" || payload.kind === "seasonal_item"
        ? `${baseUrl}/api/ingest/item`
        : `${baseUrl}/api/ingest/state`;

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Ingest-Api-Key": apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Ingest API rejected payload (HTTP ${response.status}): ${errText.slice(0, 300)}`
    );
  }

  const serverResponse = (await response.json()) as unknown;
  return { endpoint, serverResponse };
}

export async function ingestScreenshotFile(
  imagePath: string,
  options?: IngestFileOptions
): Promise<IngestFileResult> {
  const resolvedImage = path.resolve(imagePath);
  const inboxDir = resolveWorkspacePath(options?.inboxDir ?? process.env.INBOX_DIR ?? "./inbox");

  try {
    const payload = await parseScreenshotWithVision(resolvedImage, options);
    const { endpoint, serverResponse } = await pushIngestPayload(payload, {
      mcpIngestUrl: options?.mcpIngestUrl,
      ingestApiKey: options?.ingestApiKey,
      fetchImpl: options?.ingestFetchImpl ?? options?.fetchImpl,
    });

    let archivedTo: string | undefined;
    if (options?.archiveOnSuccess ?? true) {
      archivedTo = path.join(
        inboxDir,
        "processed",
        `${timestampPrefix()}_${path.basename(resolvedImage)}`
      );
      await moveFileSafely(resolvedImage, archivedTo);
    }

    return {
      status: "ok",
      imagePath: resolvedImage,
      archivedTo,
      endpoint,
      payload,
      serverResponse,
    };
  } catch (error) {
    if (options?.quarantineOnError) {
      const failedName = `${timestampPrefix()}_${path.basename(resolvedImage)}`;
      const failedPath = path.join(inboxDir, "failed", failedName);
      await moveFileSafely(resolvedImage, failedPath).catch(() => undefined);
      await fs
        .writeFile(
          `${failedPath}.error.json`,
          `${JSON.stringify(
            {
              timestamp: new Date().toISOString(),
              originalPath: resolvedImage,
              error: error instanceof Error ? error.message : String(error),
            },
            null,
            2
          )}\n`,
          "utf8"
        )
        .catch(() => undefined);
    }
    throw error;
  }
}
