# Diablo 4 MCP System (Season-Agnostic, Local-First)

A local-first TypeScript monorepo exposing a **Streamable HTTP Model Context Protocol (MCP)** server for Gemini so you can ask *"what should I farm next?"* without manually pasting screenshots or re-explaining your gear, Torment tier, boss keys, build targets, or current-season farming meta.

---

## Quick Setup Guide (Windows, ~5 Minutes)

### Prerequisites
1. **Node.js 22+** — [nodejs.org](https://nodejs.org/)
2. **One HTTPS Tunnel tool** (so Gemini Web can reach your local MCP server over HTTPS):
   - **Tailscale Funnel (Recommended — free permanent `https://*.ts.net` URL, no custom domain needed):**
     ```powershell
     winget install Tailscale.Tailscale
     ```
   - *Or* **Cloudflare Tunnel (zero account needed for temporary `*.trycloudflare.com` URLs, or permanent if you own a domain):**
     ```powershell
     winget install --id Cloudflare.cloudflared
     ```
3. *(Optional, for automatic screenshot ingestion)* **Any one Vision API key** — free tier or paid:
   - **Google Gemini API key** ([aistudio.google.com](https://aistudio.google.com/apikey)) — recommended (`gemini-2.5-flash`)
   - *or* **OpenAI API key** (`gpt-4.1-mini`)
   - *or* **Anthropic API key** (`claude-sonnet-4-5`)
   - *(No local GPU or Ollama required!)*

---

### Step 1: Clone, Install & Build

```powershell
git clone https://github.com/coder-hombre/diablo4-mcp.git
cd DiabloIV
npm install
npm run build
```

### Step 2: Generate Your Personal `.env`

Run the helper script to generate your own unique secret URL path (`MCP_PATH_PREFIX`) and local ingestion key (`INGEST_API_KEY`):

```powershell
npm run init-env
```

Then open `.env` and paste **one** API key (for screenshot parsing):

```env
GEMINI_API_KEY=your-key-here
# (or OPENAI_API_KEY=... or ANTHROPIC_API_KEY=...)
```

*(Never commit or share your `.env` file—it is gitignored automatically.)*

### Step 3: Build the Windows Launcher `.exe` (Optional, Recommended)

Build a native `Diablo4-MCP.exe` with an icon so you can pin it to your Taskbar or put a shortcut on your Desktop:

```powershell
npm run build:exe
```

- **Pin to Taskbar:** Right-click `Diablo4-MCP.exe` → **Show more options** → **Pin to taskbar**
- **Desktop Shortcut:** Right-click `Diablo4-MCP.exe` → **Show more options** → **Send to → Desktop (create shortcut)**
- *(Or simply double-click `start-d4-mcp.bat` anytime.)*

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

### Step 5: Connect in Gemini Web

1. Go to **Gemini Web → Settings → Connected Apps → Custom apps** (or **Add custom MCP server**).
2. Paste your full HTTPS URL from Step 4 and save.
3. Open a new Gemini chat and test it:
   > *"Check my Diablo 4 character and tell me what I should farm next—I have 45 minutes."*

### Step 6: Load Your Own Character & Build

The repo starts with an example Sorcerer in `data/character.json` and `data/build-target.json`. Replace it with yours using any of these methods:
- **In Gemini chat:** Tell Gemini your real class, build, Torment tier, comfortable boss Torment tier, and gear/keys—it calls `update_character_state` automatically.
- **By dropping screenshots:** Drop Diablo 4 item tooltips, stat sheets, or boss key inventory screenshots into `inbox/screenshots/`. The watcher parses them via your Vision API key, merges updates into `data/character.json`, and archives processed images to `inbox/processed/` (invalid parses go to `inbox/failed/` with an `.error.json` log).
  - *Pro tip:* Configure ShareX, Greenshot, or Windows Snipping Tool to save directly into `inbox/screenshots/`.
- **Import a build checklist:**
  ```powershell
  npm run import-build -- ./path/to/my-build.md
  ```

---

## Keeping Patch Notes & Future Seasons Up to Date

### Sync Latest Patch Notes & `d4data`
Ask Gemini *"sync the latest Diablo 4 patch notes"* or run:

```powershell
npm run sync
```

This dynamically fetches Blizzard's Diablo 4 feed, `d4guides.gg` patch summaries, and `DiabloTools/d4data` GitHub build metadata into `data/changelog.json`.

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
- **Keep your personal state private if pushing forks:** `.env` and `Diablo4-MCP.exe` are gitignored. If you customize `data/character.json` and later `git push` changes back to GitHub, avoid committing your personal character file if you want to keep starter templates clean for others.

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

## Development & Tests

```powershell
npm run build      # Typecheck & compile all workspaces
npm test           # Run Vitest unit & integration suite
npm run dev        # Run MCP server in dev mode (tsx)
npm run watch      # Run screenshot watcher standalone
npm run ingest -- ./path/to/tooltip.png   # One-shot screenshot ingest
```
