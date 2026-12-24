#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAuditService } from "./core";
import { createEngineRunner } from "./runner";
import { createMcpServer } from "./server";

async function main() {
  const service = createAuditService({ runner: createEngineRunner() });
  const server = createMcpServer(service);
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  // stdout is the MCP channel; log errors to stderr only.
  console.error("audityxe-mcp failed to start:", err);
  process.exit(1);
});
