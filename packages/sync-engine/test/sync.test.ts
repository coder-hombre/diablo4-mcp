import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DataStore } from "@d4-mcp/shared";
import {
  FetchLike,
  importSeasonFarmsFromFile,
  runSeasonDataSync,
} from "@d4-mcp/sync-engine";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const seedDataDir = path.join(rootDir, "data");

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "d4-mcp-sync-"));
  tempDirs.push(dir);
  await fs.cp(seedDataDir, dir, { recursive: true });
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const MOCK_RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Diablo IV News</title>
    <item>
      <title>Diablo IV Patch Notes 9.1.0</title>
      <link>https://news.blizzard.com/en-us/diablo4/patch-notes-9-1-0</link>
      <pubDate>Fri, 04 Dec 2026 18:00:00 GMT</pubDate>
      <description>Balance updates and loot changes for Patch 9.1.0.</description>
    </item>
    <item>
      <title>Community Spotlight</title>
      <link>https://news.blizzard.com/en-us/diablo4/community-spotlight</link>
      <pubDate>Thu, 03 Dec 2026 18:00:00 GMT</pubDate>
      <description>Fan art showcase.</description>
    </item>
  </channel>
</rss>`;

const MOCK_ARTICLE_HTML = `<!doctype html>
<html>
  <body>
    <h1>Diablo IV Patch Notes 9.1.0</h1>
    <h2>Sorcerer Class Updates</h2>
    <ul>
      <li>Lightning Spear: Increased base Critical Strike damage scaling by 15% when Fractured Winterglass is equipped.</li>
      <li>Ice Armor: Barrier duration increased from 6 seconds to 7 seconds.</li>
    </ul>
    <h2>Bosses &amp; Loot</h2>
    <ul>
      <li>Belial Hoard: Exalted Lair hoards now have an additional chance to drop Superior Lair Keys.</li>
    </ul>
  </body>
</html>`;

const MOCK_D4GUIDES_HTML = `<!doctype html>
<html>
  <body>
    <h2>Patch 9.1.0 Summary</h2>
    <ul>
      <li>Kurast Undercity: Charm Tributes now award bonus Horadric Catalysts on Torment 3 and 4.</li>
    </ul>
  </body>
</html>`;

const MOCK_GITHUB_COMMITS = [
  {
    sha: "abcdef1234567890abcdef1234567890abcdef12",
    html_url: "https://github.com/DiabloTools/d4data/commit/abcdef1234",
    commit: {
      message: "Update data for Patch 9.1.0 (9.1.0.61420)",
      committer: { date: "2026-12-05T02:15:00Z" },
    },
  },
];

const MOCK_GITHUB_COMMIT_DETAIL = {
  sha: "abcdef1234567890abcdef1234567890abcdef12",
  files: [
    { status: "added", filename: "json/base/meta/Item/S16_Seal_Archmage.itm.json" },
    { status: "modified", filename: "json/base/meta/Recipe/Horadric_Charm_Transmute.rcp.json" },
    { status: "modified", filename: "json/base/meta/Audio/ui_click.snd.json" },
  ],
};

function createMockFetch(): FetchLike {
  return async (input) => {
    const url = input.toString();
    if (url.includes("news.blizzard.com/en-us/feed/diablo-4")) {
      return new Response(MOCK_RSS_XML, { status: 200 });
    }
    if (url.includes("patch-notes-9-1-0")) {
      return new Response(MOCK_ARTICLE_HTML, { status: 200 });
    }
    if (url.includes("d4guides.gg/en/patch-notes")) {
      return new Response(MOCK_D4GUIDES_HTML, { status: 200 });
    }
    if (url.includes("api.github.com/repos/DiabloTools/d4data/commits?per_page=5")) {
      return new Response(JSON.stringify(MOCK_GITHUB_COMMITS), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("api.github.com/repos/DiabloTools/d4data/commits/abcdef1234")) {
      return new Response(JSON.stringify(MOCK_GITHUB_COMMIT_DETAIL), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  };
}

describe("Sync engine", () => {
  it("dynamically parses Blizzard feed, d4guides summary, and DiabloTools/d4data without hardcoded versions", async () => {
    const tmpDir = await makeTempDir();
    const store = new DataStore(tmpDir);

    const report = await runSeasonDataSync(store, {
      fetchImpl: createMockFetch(),
    });

    expect(report.activeVersion).toBe("9.1.0");
    expect(report.buildId).toBe("9.1.0.61420");
    expect(report.addedEntries).toBeGreaterThanOrEqual(4);
    expect(report.changedD4DataFiles).toEqual(
      expect.arrayContaining([
        "added:json/base/meta/Item/S16_Seal_Archmage.itm.json",
        "modified:json/base/meta/Recipe/Horadric_Charm_Transmute.rcp.json",
      ])
    );
    expect(report.warnings).toHaveLength(0);

    const changelog = await store.readChangelog();
    expect(changelog.activeVersion).toBe("9.1.0");
    expect(changelog.entries.some((e) => e.classes.includes("Sorcerer") && e.patch === "9.1.0")).toBe(
      true
    );

    // Running sync again should deduplicate cleanly
    const secondReport = await runSeasonDataSync(store, {
      fetchImpl: createMockFetch(),
    });
    expect(secondReport.addedEntries).toBe(0);
  });

  it("imports a new season farms.json from a Markdown guide and activates it", async () => {
    const tmpDir = await makeTempDir();
    const store = new DataStore(tmpDir);

    const mdPath = path.join(tmpDir, "season-18.md");
    await fs.writeFile(
      mdPath,
      `# Season of Eternal Embers

## Activities
- **Ember Spire** | category: seasonal | speed: fast | torment: 2 | key: emberKeys | cost: 2 | reliable: Ember Glyphs, Lair Keys | rng: Mythic Embers | tags: seasonal, keys

## Boss Loot Tables
- **Ashen Lord** | tier: Pinnacle | location: Cinder Vault | key: emberKeys | cost: 4 | uniques: Harlequin Crest, Fractured Winterglass | bonus: Tier 4 Ember Glyphs

## Targeted Slot Farms
- amulet | methods: Ashen Lord, Ember Spire Bargain | currency: emberKeys

## Crafting Recipes
- **Ember Transmute** | station: Cinder Anvil | inputs: 3x Ember Glyphs, 1000000 Gold | output: Random Tier 3 Glyph | tags: seasonal

## Seasonal Passives
- **Spark of Ashen Fortune** | group: Cinder Blessings | effect: +25% Ember Keys from Helltide | for: keys, seasonal
`,
      "utf8"
    );

    const imported = await importSeasonFarmsFromFile(store, "season-18", mdPath, {
      activate: true,
    });

    expect(imported.activated).toBe(true);
    expect(imported.farms.seasonName).toBe("Season of Eternal Embers");
    expect(imported.farms.activities).toHaveLength(1);
    expect(imported.farms.bossLootTables).toHaveLength(1);
    expect(imported.farms.targetedSlotFarms[0]?.slot).toBe("amulet");
    expect((await store.readActiveSeason()).activeSeason).toBe("season-18");
  });
});
