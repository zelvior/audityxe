// Hosted MCP server for audityxe.xyz (Streamable HTTP, stateless).
//
// Deliberately discovery-only: it never runs an audit. Audits run on the
// user's machine through the audityxe-mcp package, so the hosted endpoint
// adds no compute cost and no quota. Stateless mode means every request is
// handled on its own, which suits serverless hosting.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import {
  AUDIT_CATEGORIES,
  CLIENT_SETUPS,
  HOSTED_STEPS,
  LOCAL_CONFIG,
  MCP_HOSTED_URL,
  MCP_PACKAGE,
  SOURCE_STEPS,
  clientSetupById,
} from "./mcp-content";

export const HOSTED_SERVER_NAME = "audityxe";
export const HOSTED_SERVER_VERSION = "1.0.0";
/** Requests above this size are rejected before parsing. */
export const MAX_BODY_BYTES = 64 * 1024;

const CLIENT_IDS = CLIENT_SETUPS.map((c) => c.id) as [string, ...string[]];

function jsonText(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

export function createHostedMcpServer(now: () => Date = () => new Date()): McpServer {
  const server = new McpServer({ name: HOSTED_SERVER_NAME, version: HOSTED_SERVER_VERSION });

  server.registerTool(
    "audityxe_status",
    {
      title: "Hosted endpoint status",
      description: "Returns the status of the hosted Audityxe MCP endpoint and where audits run.",
      annotations: { readOnlyHint: true },
    },
    async () =>
      jsonText({
        server: HOSTED_SERVER_NAME,
        version: HOSTED_SERVER_VERSION,
        status: "ok",
        time: now().toISOString(),
        mode: "discovery-only",
        audits: `Run audits locally with the ${MCP_PACKAGE} package (audit_website, get_fix_prompt).`,
        endpoint: MCP_HOSTED_URL,
      })
  );

  server.registerTool(
    "list_audit_categories",
    {
      title: "List audit categories",
      description: "Lists the six audit categories and what each one checks.",
      annotations: { readOnlyHint: true },
    },
    async () => jsonText({ scale: "0-10", categories: AUDIT_CATEGORIES })
  );

  server.registerTool(
    "get_setup_instructions",
    {
      title: "Get setup instructions",
      description: "Returns the connection steps and config snippet for one MCP client.",
      inputSchema: {
        client: z.enum(CLIENT_IDS).describe("Which client to set up."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ client }) => {
      const setup = clientSetupById(client);
      if (!setup) {
        return { content: [{ type: "text" as const, text: `Unknown client: ${client}` }], isError: true };
      }
      return jsonText({
        client: setup.label,
        location: setup.location,
        steps: setup.steps,
        snippet: setup.snippet,
        fallback: { note: "Use this when you want to run the server from a clone of the repository.", steps: SOURCE_STEPS },
        config: LOCAL_CONFIG,
        hosted: { url: MCP_HOSTED_URL, steps: HOSTED_STEPS },
      });
    }
  );

  return server;
}

function jsonError(status: number, code: number, message: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/**
 * Handles one MCP request. Only POST carries JSON-RPC messages in stateless
 * mode. GET (server-to-client streaming) and DELETE (session end) do not apply.
 */
export async function handleHostedMcpRequest(req: Request, now: () => Date = () => new Date()): Promise<Response> {
  if (req.method !== "POST") {
    return jsonError(405, -32000, "Method not allowed. Send MCP requests with POST.", { Allow: "POST" });
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return jsonError(413, -32600, `Request body exceeds ${MAX_BODY_BYTES} bytes.`);
  }
  // Content-Length can be absent or wrong (chunked bodies), so enforce the limit on the real bytes.
  const body = await req.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) {
    return jsonError(413, -32600, `Request body exceeds ${MAX_BODY_BYTES} bytes.`);
  }
  const forwarded = new Request(req.url, { method: "POST", headers: req.headers, body });

  const server = createHostedMcpServer(now);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(forwarded);
  } finally {
    await transport.close();
    await server.close();
  }
}
