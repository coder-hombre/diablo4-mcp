# Diablo 4 MCP System (Season-Agnostic, Local-First)

A local-first TypeScript monorepo exposing a **Streamable HTTP Model Context Protocol (MCP)** server for Gemini so you can ask *"what should I farm next?"* without manually pasting screenshots or re-explaining your gear, Torment tier, boss keys, build targets, or current-season farming meta.

---

## Quick Setup Guide (Windows, ~3 Minutes)

### Prerequisites
- **Windows 10/11** (Node.js 22+ LTS and Tailscale can both be auto-installed by `setup-windows.bat`!)
- *(Optional, for automatic screenshot ingestion)* **Any one Vision API key** — free tier or paid:
  - **Google Gemini API key** ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)) — recommended, free tier available (`gemini-3.5-flash-lite`)
  - *or* **OpenAI API key** (`gpt-4.1-mini`)
  - *or* **Anthropic API key** (`claude-sonnet-4-5`)
  - *(No local GPU or Ollama required!)*

---

### Option A: One-Click Windows Setup Wizard (Easiest)

1. Download the latest **Release ZIP** (or `git clone` this repo) and unzip it to a folder (e.g., `C:\Diablo4-MCP`).
2. Double-click **`setup-windows.bat`**. The wizard handles everything interactively without needing to edit any files:
   - Checks for **Node.js 22+ LTS** and offers to install/upgrade it automatically via `winget`
   - Installs packages & builds the project
   - Generates your private random `.env` secrets
   - Prompts you to paste your **Gemini / OpenAI / Anthropic API key**
   - Builds **`Diablo4-MCP.exe`** and offers to put a shortcut on your Desktop
   - Offers to install **Tailscale** for a free permanent HTTPS URL (no custom domain needed)
3. Skip straight to **Step 4** below!

---

### Option B: Manual CLI Setup

```powershell
git clone https://github.com/coder-hombre/diablo4-mcp.git
cd DiabloIV
npm install
npm run build
npm run init-env      # generates .env with random secrets
npm run build:exe     # builds Diablo4-MCP.exe (pinnable to Taskbar/Desktop)
```

Open `.env` and paste your `GEMINI_API_KEY` (or `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`), and install either `winget install Tailscale.Tailscale` (permanent URL) or `winget install --id Cloudflare.cloudflared`.

---

### Step 4: Start the Launcher & Get Your Permanent HTTPS URL

1. If using **Tailscale**, open Tailscale from your Start Menu / system tray and sign in (one-time).
2. Double-click **`Diablo4-MCP.exe`** (or **`start-d4-mcp.bat`**). It starts:
   - The MCP server (`http://127.0.0.1:8787`)
   - The screenshot watcher (`./inbox/screenshots/`)
   - Tailscale Funnel (preferred if installed) or Cloudflare Tunnel
3. **First Tailscale run only:** Tailscale prints a one-click link (`https://login.tailscale.com/f/funnel?...`) to enable Funnel & HTTPS certificates on your account. Open it and click **Enable**.
4. Copy the `https://...` domain printed in the launcher window and append your `Gemini Suffix` from the top of the launcher output:
   ```text
   https://<your-pc>.<your-tailnet>.ts.net/d4-<your-random-hex>/mcp
   ```

### Step 5: Connect Your AI Client (Gemini, Claude, or ChatGPT)

Your server uses standard **Streamable HTTP MCP**, so the exact same HTTPS URL from Step 4 works across **Gemini**, **Claude**, and **ChatGPT**. *(Leave Authentication set to **None**—your unguessable 128-bit secret path acts as the personal access token.)*

#### Option 1: Google Gemini Web (`gemini.google.com`)
1. Go to **Settings → Personal Intelligence → Connected Apps → + Custom**.
2. Name it **Diablo 4 MCP**, paste your full HTTPS URL (`https://<your-pc>.<your-tailnet>.ts.net/d4-<hex>/mcp`), save, and ensure its toggle is **ON**.
3. **Important — prevent Gemini from searching Google Drive instead:**
   - In a normal chat, type **`@`** and pick **Diablo 4 MCP** (e.g., `@Diablo 4 MCP check my character and tell me what to farm next`).
   - **Recommended permanent fix:** Create a **Gem** (**Gems → New Gem → "Diablo 4 Coach"**) with these instructions so you never have to `@mention` it:
     ```text
     For every question about Diablo 4 gear, stats, boss keys, builds, patch notes, gear comparisons, switching characters/alts, or what to farm next, ALWAYS call my connected Diablo 4 MCP tools (get_farming_plan, get_character_state, update_character_state, compare_gear, manage_characters, get_farm_reference, get_season_changelog, sync_season_data). Never search Google Drive for my Diablo 4 character or build data. Always clearly separate official Blizzard patch notes from datamined or community-discovered undocumented changes.
     ```

#### Option 2: Claude (`claude.ai` & Claude Desktop)
1. Open **[claude.ai](https://claude.ai)** (or Claude Desktop) and go to **Settings → Connectors**.
2. Click **Add Custom Connector**.
3. Enter **Name:** `Diablo 4 MCP` and **MCP Server URL:** `https://<your-pc>.<your-tailnet>.ts.net/d4-<hex>/mcp`, then click **Connect**.
4. In a new chat (or a dedicated **Diablo 4** Project), make sure the **Diablo 4 MCP** connector is enabled in the tools menu and ask:
   > *"Check my Diablo 4 character and tell me what I should farm next—I have 45 minutes."*

#### Option 3: ChatGPT (`chatgpt.com`)
1. Open **[chatgpt.com](https://chatgpt.com)** → **Settings → Apps & Connectors** (or **Connectors**) and enable **Developer Mode** under Advanced / Developer settings *(requires a ChatGPT plan that supports custom MCP connectors)*.
2. Click **Create** / **Add Custom MCP Server**.
3. Enter **Name:** `Diablo 4 MCP`, **MCP Server URL:** `https://<your-pc>.<your-tailnet>.ts.net/d4-<hex>/mcp`, **Authentication:** None, and save.
4. Enable the **Diablo 4 MCP** app in a new chat and ask what to farm next.

> **Verify it's connected:** Watch your `Diablo4-MCP.exe` console window—when Gemini, Claude, or ChatGPT calls your server, you'll immediately see a live log line like `[mcp] tools/call -> get_farming_plan`.

### Step 6: Load Your Own Character & Build

The repo starts with an example Sorcerer in `data/character.json` and `data/build-target.json`. Replace it with yours using any of these methods:
- **In Gemini chat:** Tell Gemini your real class, build, Torment tier, comfortable boss Torment tier, and gear/keys—it calls `update_character_state` automatically.
- **By dropping screenshots:**
  - **Single item / stat sheet / keys:** Drop a screenshot into `inbox/screenshots/`—the watcher parses it via your Vision API key, merges updates into `data/character.json`, and archives the image to `inbox/processed/`.
  - **Side-by-side gear comparison:** Hover over a new drop in your inventory so Diablo 4 shows both tooltips (Equipped + New Drop) side-by-side and press your screenshot hotkey. The watcher detects it as `gear_compare`, posts to `/api/ingest/compare` **without overwriting your equipped gear**, prints an instant verdict in `Diablo4-MCP.exe`, and makes it available to `compare_gear` so you can ask Gemini *"should I equip that new drop?"*.
- **Multiple Characters / Alts:** Just tell your AI *"create a new Spiritborn character named Kael for Quill Volley and switch to it"* or *"switch back to Zuko"* (`manage_characters`). Switching your active character automatically routes future screenshots, comparisons, and farming plans to that character (all stored in gitignored `data/profiles/`).
- **Import a build checklist:**
  ```powershell
  npm run import-build -- ./path/to/my-build.md
  # Or target a specific alt profile:
  npm run import-build -- ./path/to/alt-build.md --profile kael
  ```

### Step 7 (Optional): One-Hotkey Auto-Screenshots (ShareX / Greenshot / Snipping Tool)

Instead of dragging screenshots manually, bind a hotkey so capturing an item tooltip or stat sheet in-game automatically updates your character:

#### ShareX (Recommended — one-tap hotkey just for Diablo 4)
1. Install [ShareX](https://getsharex.com/) (or `winget install ShareX.ShareX`).
2. Open **ShareX → Hotkey settings → Add**.
3. Pick a Diablo 4 capture hotkey (e.g., `Ctrl + Shift + D` or `F9`) and set **Task** to:
   - **Capture → Capture active window** *(Recommended — zero overlay, zero dragging! Just hover over an item tooltip or open your stat sheet and tap the hotkey once)*, **OR**
   - **Capture → Capture region (Light)** *(snaps and closes immediately as soon as you release the mouse button; avoids ShareX's multi-region crop toolbar staying open)*.
4. Click the gear icon on that hotkey:
   - **Task tab:** check **Override after capture settings** → enable **Save image to file** (uncheck Upload).
   - **Paths tab:** check **Override screenshots folder** → set **Custom screenshots folder** to your `<repo>\inbox\screenshots` path, and clear **Sub folder pattern** (leave it blank so images save directly inside `inbox\screenshots`, not dated subfolders).
5. In Diablo 4 (Borderless Windowed mode), hover over a new drop and press your hotkey—`Diablo4-MCP.exe` logs `[ingested]` a few seconds later!

#### Greenshot
1. Right-click the Greenshot tray icon → **Preferences → Output** → set **Storage location** to `<repo>\inbox\screenshots`.
2. In **Destination**, check **Save directly (using preferred file output settings)**.

#### Windows Snipping Tool (Built-in, no install)
1. Open **Snipping Tool** → click **`...` → Settings**.
2. Turn ON **Automatically save original screenshots**, click **Change** next to the save folder, and pick `<repo>\inbox\screenshots`.
3. Press **`Win + Shift + S`** in-game, drag around a tooltip or stat sheet, and it auto-ingests.

---

## Updating to the Latest Version

Whenever a new release is published, **`Diablo4-MCP.exe` automatically prompts on startup**: *"New version vX.Y.Z available — Update now before starting? [Y/n]"*. Just press **Enter** to update inline and launch immediately!

You can also update manually anytime by double-clicking **`update-diablo-mcp.bat`** (works for **both** `git clone` installs and GitHub Release ZIP installs). It pulls the latest code/release, installs updated packages, rebuilds, and **strictly preserves** your `.env`, `data/character.json`, `data/build-target.json`, `data/pending-compare.json`, and `inbox/`.

---

## Keeping Patch Notes & Future Seasons Up to Date

### Sync Official Patch Notes, Datamined Data & Community Undocumented Changes
Ask Gemini *"sync the latest Diablo 4 patch notes and undocumented changes"* or run:

```powershell
npm run sync
```

This dynamically fetches and **strictly separates** three source types in `data/changelog.json`:
- **`official_patch_notes`** (`official`) — Official Blizzard patch notes & `d4guides.gg` official patch summaries
- **`datamined`** (`datamined`) — `DiabloTools/d4data` GitHub build/file diffs & datamined findings
- **`community_undocumented`** (`community_verified` / `community_reported`) — Stealth changes, hidden mechanics, and community-discovered bugs from Wowhead Diablo 4 RSS, Google News Diablo 4 community feed, `d4guides.gg` community news, or recorded directly via Gemini chat (`recordUndocumentedChange`).

### Roll Into Future Seasons (Season 17+) with Zero Code Changes
All seasonal mechanics (containers, slotted items, keys, boss loot tables, crafting recipes, passives) are 100% data-driven. To roll into a new season:

```powershell
npm run import-season -- season-17 ./path/to/season-17-guide.md --activate
```

Or drop a JSON file into `data/seasons/season-17/farms.json` and switch `data/seasons/active.json` (or ask Gemini to call `sync_season_data` with `switchToSeason: "season-17"`).

---

## Security & Privacy Notes

- **No network or PC exposure:** Tailscale Funnel / Cloudflare Tunnel only forwards HTTPS to this single Node app on port `8787`. No other ports, files, shell access, or Windows credentials are exposed. Closing the launcher stops both the server and the tunnel.
- **Unguessable endpoint:** Your `MCP_PATH_PREFIX` has 128 bits of cryptographic randomness and is encrypted inside HTTPS. Unprefixed external probes to `/`, `/mcp`, and `/health` return `404`.
- **Localhost-only ingest:** `/api/ingest/item` and `/api/ingest/state` reject any external/proxied request (`Tailscale-Funnel-Request`, `CF-Connecting-IP`, `X-Forwarded-For`, etc.) with `403` and require `INGEST_API_KEY` (`401`).
- **Personal state stays private & gitignored:** `.env`, `Diablo4-MCP.exe`, `data/character.json`, `data/build-target.json`, `data/pending-compare.json`, and `data/profiles/` are all gitignored and preserved across updates. Clean starter templates live in `data/character.example.json` and `data/build-target.example.json` and auto-copy on first setup.

---

## Architecture & MCP Tools

- **`packages/shared`**: Season-agnostic Zod schemas, atomic JSON store, gap analyzer, and ranked farming planner.
- **`packages/mcp-server`**: Express + `@modelcontextprotocol/sdk` (`StreamableHTTPServerTransport`) server + localhost-only ingest REST API.
- **`packages/sync-engine`**: Blizzard feed parser, `d4guides.gg` summary parser, `DiabloTools/d4data` GitHub metadata sync, and season loader/importer.
- **`packages/local-ingest`**: Multi-provider vision watcher (**Gemini**, **OpenAI**, **Anthropic**, plus optional Ollama/custom OpenAI-compatible endpoints) and Markdown/JSON build importer.

| MCP Tool | Annotations | Purpose |
| --- | --- | --- |
| `get_farming_plan` | `readOnlyHint: true` | Diffs character vs build target and returns ranked farming steps, Torment tiers, boss loot picks, key-spending order, crafting & patch context. |
| `get_character_state` | `readOnlyHint: true` | Reads `character.json`, `build-target.json`, and/or computed `gaps` by section. |
| `update_character_state` | `destructiveHint: false`, `idempotentHint: true` | Merges partial gear, key deltas, Torment tier, seasonal loadout, or build target updates from chat. |
| `get_farm_reference` | `readOnlyHint: true` | Searches active season `farms.json` by item, slot, boss, material, recipe, passive, or activity. |
| `get_season_changelog` | `readOnlyHint: true` | Filters `changelog.json` by `sincePatch`, `class`, or `keyword`. |
| `sync_season_data` | `destructiveHint: false`, `openWorldHint: true` | Syncs Blizzard feed, `d4guides.gg`, and `DiabloTools/d4data`, or switches `seasons/active.json`. |
| `compare_gear` | `readOnlyHint: true` | Compares the latest side-by-side comparison screenshot (or an ad-hoc item from chat) against your equipped slot & target build without modifying `character.json`. |
| `manage_characters` | `destructiveHint: false` | Lists, creates, switches between, or deletes Diablo 4 character profiles so multiple alts each keep their own gear, build target, and comparisons. |

## Development & Tests

```powershell
npm run build      # Typecheck & compile all workspaces
npm test           # Run Vitest unit & integration suite
npm run dev        # Run MCP server in dev mode (tsx)
npm run watch      # Run screenshot watcher standalone
npm run ingest -- ./path/to/tooltip.png   # One-shot screenshot ingest
npm run release -- patch                  # Build, test, bump version, push, and publish GitHub Release (patch|minor|major)
```
