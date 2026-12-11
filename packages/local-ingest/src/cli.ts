import dotenv from "dotenv";
import path from "node:path";
import { DataStore, findWorkspaceRoot } from "@d4-mcp/shared";
import { ingestScreenshotFile } from "./ingest-service.js";
import { startScreenshotWatcher } from "./watcher.js";
import { importBuildTargetFromFile } from "./import-build.js";

dotenv.config({ path: path.join(findWorkspaceRoot(), ".env") });

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "ingest") {
    const noArchive = rest.includes("--no-archive");
    const targetPath = rest.find((arg) => !arg.startsWith("--"));
    if (!targetPath) {
      console.error("Usage: npm run ingest -- <image-path> [--no-archive]");
      process.exit(1);
    }
    const result = await ingestScreenshotFile(targetPath, {
      archiveOnSuccess: !noArchive,
      quarantineOnError: false,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "watch") {
    const watcher = await startScreenshotWatcher({
      onProcessed: (filePath, kind) => {
        console.log(`[ingested] ${filePath} (${kind})`);
      },
      onError: (filePath, err) => {
        console.error(`[failed] ${filePath}: ${err.message}`);
      },
    });
    console.log(`Watching Diablo 4 screenshots in ${watcher.screenshotsDir} ...`);
    process.on("SIGINT", () => {
      watcher.close();
      process.exit(0);
    });
    return;
  }

  if (command === "import-build") {
    let profileId: string | undefined;
    let sourcePath: string | undefined;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--profile" && rest[i + 1]) {
        profileId = rest[++i];
      } else if (arg && !arg.startsWith("--") && !sourcePath) {
        sourcePath = arg;
      }
    }
    if (!sourcePath) {
      console.error("Usage: npm run import-build -- <path-to-build.md-or-json> [--profile <id>]");
      process.exit(1);
    }
    const store = new DataStore();
    const resolvedProfile = await store.resolveProfileId(profileId);
    const saved = await importBuildTargetFromFile(store, sourcePath, resolvedProfile);
    console.log(
      JSON.stringify(
        {
          status: "ok",
          profileId: resolvedProfile,
          buildName: saved.buildName,
          class: saved.class,
          slotsConfigured: Object.keys(saved.slots).length,
          seasonalGoals: saved.seasonalGoals.length,
        },
        null,
        2
      )
    );
    return;
  }

  console.error(
    "Unknown command. Available: ingest <image-path>, watch, import-build <file>"
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
