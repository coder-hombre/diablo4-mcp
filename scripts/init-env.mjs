import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const envPath = path.resolve(".env");
const force = process.argv.includes("--force");

// Ensure local gitignored character & build-target JSON files exist from templates
for (const [exampleFile, liveFile] of [
  ["data/character.example.json", "data/character.json"],
  ["data/build-target.example.json", "data/build-target.json"],
]) {
  const src = path.resolve(exampleFile);
  const dest = path.resolve(liveFile);
  if (!fs.existsSync(dest) && fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`Initialized ${liveFile} from ${exampleFile}`);
  }
}

if (fs.existsSync(envPath) && !force) {
  console.log(".env already exists. Pass --force to regenerate it (this will replace your secrets).");
  process.exit(0);
}

const ingestKey = `d4ing_${crypto.randomBytes(24).toString("hex")}`;
const pathToken = `/d4-${crypto.randomBytes(16).toString("hex")}`;

const content = `# MCP Server
PORT=8787
HOST=127.0.0.1
# Secret URL path prefix for personal deployment behind Tailscale Funnel / Cloudflare Tunnel
MCP_PATH_PREFIX=${pathToken}

# Localhost-only REST ingestion endpoint authentication
INGEST_API_KEY=${ingestKey}

# Data & Inbox paths (relative to repo root or absolute)
DATA_DIR=./data
INBOX_DIR=./inbox
MCP_INGEST_URL=http://127.0.0.1:8787

# Screenshot Vision Ingest — paste ANY ONE API key below (auto-detected, no Ollama required):
#   auto | gemini | openai | anthropic | ollama | custom
VISION_PROVIDER=auto
GEMINI_API_KEY=
OPENAI_API_KEY=
ANTHROPIC_API_KEY=

# Optional overrides (leave blank to use provider defaults:
#   gemini -> gemini-3.5-flash-lite, openai -> gpt-4.1-mini, anthropic -> claude-sonnet-4-5)
VISION_MODEL=
VISION_API_BASE_URL=
VISION_API_KEY=

# Optional GitHub token to raise rate limits for DiabloTools/d4data sync
GITHUB_TOKEN=
`;

fs.writeFileSync(envPath, content, "utf8");
console.log("Created .env with fresh random secrets!");
console.log(`  Your MCP path suffix: ${pathToken}/mcp`);
console.log("  Next: open .env and paste your GEMINI_API_KEY (or OPENAI_API_KEY / ANTHROPIC_API_KEY).");
