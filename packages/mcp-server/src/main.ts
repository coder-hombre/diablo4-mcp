import dotenv from "dotenv";
import path from "node:path";
import { findWorkspaceRoot } from "@d4-mcp/shared";
import { createServerApp } from "./app.js";

dotenv.config({ path: path.join(findWorkspaceRoot(), ".env") });

const port = Number.parseInt(process.env.PORT ?? "8787", 10);
const host = process.env.HOST ?? "127.0.0.1";

const { app, mcpEndpoint } = createServerApp();

app.listen(port, host, () => {
  console.log(`Diablo 4 MCP server listening on http://${host}:${port}`);
  console.log(`  Streamable HTTP MCP: http://${host}:${port}${mcpEndpoint}`);
  console.log(`  Health check:        http://${host}:${port}/health`);
  console.log(`  Local ingest API:    http://${host}:${port}/api/ingest/{item,state,compare}`);
});
