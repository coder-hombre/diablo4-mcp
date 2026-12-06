import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { resolveWorkspacePath } from "@d4-mcp/shared";
import { IngestFileOptions, ingestScreenshotFile } from "./ingest-service.js";

const SUPPORTED_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

async function waitForFileStability(filePath: string, attempts = 6, delayMs = 200): Promise<boolean> {
  let prevSize = -1;
  for (let i = 0; i < attempts; i++) {
    try {
      const stat = await fsp.stat(filePath);
      if (stat.isFile() && stat.size > 0 && stat.size === prevSize) {
        return true;
      }
      prevSize = stat.size;
    } catch {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return prevSize > 0;
}

export async function startScreenshotWatcher(
  options?: IngestFileOptions & {
    onProcessed?: (filePath: string, kind: string) => void;
    onError?: (filePath: string, error: Error) => void;
  }
): Promise<{ close: () => void; screenshotsDir: string }> {
  const inboxDir = resolveWorkspacePath(options?.inboxDir ?? process.env.INBOX_DIR ?? "./inbox");
  const screenshotsDir = path.join(inboxDir, "screenshots");

  await fsp.mkdir(screenshotsDir, { recursive: true });
  await fsp.mkdir(path.join(inboxDir, "processed"), { recursive: true });
  await fsp.mkdir(path.join(inboxDir, "failed"), { recursive: true });

  const inFlight = new Set<string>();

  const handleCandidate = async (filename: string) => {
    const ext = path.extname(filename).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.has(ext)) return;
    const fullPath = path.join(screenshotsDir, filename);
    if (inFlight.has(fullPath)) return;
    inFlight.add(fullPath);

    try {
      const stable = await waitForFileStability(fullPath);
      if (!stable) return;
      const result = await ingestScreenshotFile(fullPath, {
        ...options,
        inboxDir,
        archiveOnSuccess: true,
        quarantineOnError: true,
      });
      options?.onProcessed?.(fullPath, result.payload.kind);
    } catch (error) {
      options?.onError?.(
        fullPath,
        error instanceof Error ? error : new Error(String(error))
      );
    } finally {
      inFlight.delete(fullPath);
    }
  };

  // Process any files already waiting in inbox/screenshots
  const existing = await fsp.readdir(screenshotsDir);
  for (const name of existing) {
    void handleCandidate(name);
  }

  const watcher = fs.watch(screenshotsDir, (_eventType, filename) => {
    if (!filename) return;
    void handleCandidate(filename.toString());
  });

  return {
    screenshotsDir,
    close: () => watcher.close(),
  };
}
