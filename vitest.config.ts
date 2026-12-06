import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@d4-mcp/shared": path.resolve(rootDir, "packages/shared/src/index.ts"),
      "@d4-mcp/sync-engine": path.resolve(rootDir, "packages/sync-engine/src/index.ts"),
      "@d4-mcp/local-ingest": path.resolve(rootDir, "packages/local-ingest/src/index.ts"),
      "@d4-mcp/mcp-server": path.resolve(rootDir, "packages/mcp-server/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.ts"],
    testTimeout: 15000,
  },
});
