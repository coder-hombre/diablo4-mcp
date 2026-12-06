import dotenv from "dotenv";
import path from "node:path";
import { DataStore, findWorkspaceRoot } from "@d4-mcp/shared";
import { importSeasonFarmsFromFile } from "./season-loader.js";

dotenv.config({ path: path.join(findWorkspaceRoot(), ".env") });

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const activate = args.includes("--activate");
  const positional = args.filter((a) => !a.startsWith("--"));

  const [seasonId, sourcePath] = positional;
  if (!seasonId || !sourcePath) {
    console.error(
      "Usage: npm run import-season -- <season-id> <path-to-json-or-md> [--activate]"
    );
    process.exit(1);
  }

  const store = new DataStore();
  const result = await importSeasonFarmsFromFile(store, seasonId, sourcePath, {
    activate,
  });
  console.log(
    JSON.stringify(
      {
        status: "ok",
        seasonId: result.seasonId,
        seasonName: result.farms.seasonName,
        activated: result.activated,
        activities: result.farms.activities.length,
        bossLootTables: result.farms.bossLootTables.length,
        craftingRecipes: result.farms.craftingRecipes.length,
        seasonalPassives: result.farms.seasonalPassives.length,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Season import failed:", err);
  process.exit(1);
});
