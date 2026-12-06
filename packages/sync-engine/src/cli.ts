import dotenv from "dotenv";
import path from "node:path";
import { DataStore, findWorkspaceRoot } from "@d4-mcp/shared";
import { runSeasonDataSync } from "./sync.js";

dotenv.config({ path: path.join(findWorkspaceRoot(), ".env") });

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let switchToSeason: string | undefined;
  let dataDir: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--season" && args[i + 1]) {
      switchToSeason = args[++i];
    } else if (arg === "--data-dir" && args[i + 1]) {
      dataDir = args[++i];
    }
  }

  const store = new DataStore(dataDir);
  const report = await runSeasonDataSync(store, { switchToSeason });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error("Sync failed:", err);
  process.exit(1);
});
