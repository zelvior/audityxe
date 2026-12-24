import assert from "node:assert/strict";
import { handleHostedMcpRequest, MAX_BODY_BYTES } from "../lib/mcp-hosted";
import { getMcpStatus, lookupNpmStatus, resetNpmStatusCache, NPM_CACHE_MS } from "../lib/mcp-status";
import { CLIENT_SETUPS, AUDIT_CATEGORIES, AGENT_PROMPT, LOCAL_CONFIG, TOOLS, clientSetupById, MCP_PACKAGE } from "../lib/mcp-content";
import { GET as statusGET } from "../app/api/mcp/status/route";
import { createMcpRoute } from "../lib/mcp-route";
import { createMemoryOAuthStore, createMemoryRateStore } from "../lib/mcp-oauth-store";
import { MCP_RESOURCE, OAUTH_ISSUER } from "../lib/mcp-config";
import { newSecret, hashSecret } from "../lib/mcp-oauth";

// The hosted endpoint now requires an OAuth access token. These tests run the full gateway
// against in-memory stores, with a real token issued for the MCP resource.
const testStore = createMemoryOAuthStore();
const testRoute = createMcpRoute(() => ({
  store: testStore,
  rate: createMemoryRateStore(),
  issuer: OAUTH_ISSUER,
  resource: MCP_RESOURCE,
  ipOf: () => "test-ip",
  isUserAllowed: async () => true,
}));
const TEST_TOKEN = newSecret();
testStore._tokens.set(hashSecret(TEST_TOKEN), {
  tokenHash: hashSecret(TEST_TOKEN), kind: "access", clientId: "test-client", uid: "test-user",
  scope: "mcp", resource: MCP_RESOURCE, familyId: "test-family", expiresAt: Date.now() + 3_600_000,
  used: false, revoked: false, createdAt: Date.now(),
});
const withAuth = (req: Request) => {
  const h = new Headers(req.headers);
  h.set("authorization", `Bearer ${TEST_TOKEN}`);
  return new Request(req, { headers: h });
};
const mcpPOST = (req: Request) => testRoute.POST(withAuth(req));
const mcpGET = (req: Request) => testRoute.GET(withAuth(req));
const mcpDELETE = (req: Request) => testRoute.DELETE(withAuth(req));

const HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

function rpc(method: string, params: unknown = {}, id = 1) {
  return new Request("https://audityxe.xyz/api/mcp", {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

async function json(res: Response) {
  return { status: res.status, body: await res.json() as any };
}

async function run() {
  // Protocol: initialize
  {
    const { status, body } = await json(await mcpPOST(rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0.0.0" },
    })));
    assert.equal(status, 200);
    assert.equal(body.result.serverInfo.name, "audityxe");
    assert.ok(body.result.capabilities.tools, "advertises tools");
  }

  // tools/list: discovery only, never audit tools
  {
    const { body } = await json(await mcpPOST(rpc("tools/list")));
    const names = body.result.tools.map((t: any) => t.name).sort();
    assert.deepEqual(names, ["audityxe_status", "get_setup_instructions", "list_audit_categories"]);
    assert.ok(!names.includes("audit_website"), "hosted endpoint must not expose audits");
    for (const t of body.result.tools) assert.equal(t.annotations?.readOnlyHint, true, `${t.name} is read-only`);
  }

  // tools/call: status
  {
    const { body } = await json(await mcpPOST(rpc("tools/call", { name: "audityxe_status", arguments: {} })));
    const payload = JSON.parse(body.result.content[0].text);
    assert.equal(payload.status, "ok");
    assert.equal(payload.mode, "discovery-only");
    assert.match(payload.audits, /audityxe-mcp/);
  }

  // tools/call: categories
  {
    const { body } = await json(await mcpPOST(rpc("tools/call", { name: "list_audit_categories", arguments: {} })));
    const payload = JSON.parse(body.result.content[0].text);
    assert.equal(payload.categories.length, 6);
    assert.equal(payload.scale, "0-10");
  }

  // tools/call: setup instructions for every client
  for (const c of CLIENT_SETUPS) {
    const { body } = await json(await mcpPOST(rpc("tools/call", { name: "get_setup_instructions", arguments: { client: c.id } })));
    assert.notEqual(body.result.isError, true, `${c.id} resolves`);
    const payload = JSON.parse(body.result.content[0].text);
    assert.equal(payload.client, c.label);
    assert.ok(payload.steps.length >= 2);
    assert.ok(payload.snippet.length > 10);
  }

  // Invalid client is rejected by the schema (error result or JSON-RPC error)
  {
    const { body } = await json(await mcpPOST(rpc("tools/call", { name: "get_setup_instructions", arguments: { client: "notepad" } })));
    assert.ok(body.error || body.result?.isError, "unknown client is an error");
  }

  // Transport: only POST is accepted
  {
    const get = await mcpGET(new Request("https://audityxe.xyz/api/mcp", { method: "GET" }));
    assert.equal(get.status, 405);
    assert.equal(get.headers.get("allow"), "POST");
    const del = await mcpDELETE(new Request("https://audityxe.xyz/api/mcp", { method: "DELETE" }));
    assert.equal(del.status, 405);
  }

  // Transport: malformed JSON is a client error, not a crash
  {
    const res = await mcpPOST(new Request("https://audityxe.xyz/api/mcp", { method: "POST", headers: HEADERS, body: "{not json" }));
    assert.ok(res.status >= 400 && res.status < 500, `malformed JSON gives 4xx, got ${res.status}`);
  }

  // Transport: oversize bodies are refused, both with and without Content-Length
  {
    const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { pad: "x".repeat(MAX_BODY_BYTES) } });
    const declared = await handleHostedMcpRequest(new Request("https://audityxe.xyz/api/mcp", {
      method: "POST", headers: { ...HEADERS, "content-length": String(big.length) }, body: big,
    }));
    assert.equal(declared.status, 413);
    const chunkedLike = await handleHostedMcpRequest(new Request("https://audityxe.xyz/api/mcp", {
      method: "POST", headers: HEADERS, body: big,
    }));
    assert.equal(chunkedLike.status, 413);
  }

  // Stateless: two requests do not share state, and no session header is issued
  {
    const a = await mcpPOST(rpc("tools/list", {}, 1));
    const b = await mcpPOST(rpc("tools/list", {}, 2));
    assert.equal(a.headers.get("mcp-session-id"), null);
    assert.equal((await json(b)).body.id, 2);
  }

  // Status endpoint shape and in-process probe
  {
    resetNpmStatusCache();
    const res = await statusGET();
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body: any = await res.json();
    assert.equal(body.hosted.ok, true);
    assert.deepEqual(body.hosted.tools, ["audityxe_status", "get_setup_instructions", "list_audit_categories"]);
    assert.equal(typeof body.hosted.latencyMs, "number");
    assert.equal(body.npm.package, MCP_PACKAGE);
    assert.ok(["true", "false", "null"].includes(String(body.npm.published)));
  }

  // npm status: 404 means not published; 200 means published; errors are reported, not thrown
  {
    resetNpmStatusCache();
    let now = 1_000_000;
    let calls = 0;
    const fake404 = (async () => { calls++; return new Response("{}", { status: 404 }); }) as typeof fetch;
    const r1 = await lookupNpmStatus({ fetchFn: fake404, now: () => now });
    assert.equal(r1.published, false);
    assert.equal(r1.error, null);
    await lookupNpmStatus({ fetchFn: fake404, now: () => now + 1000 });
    assert.equal(calls, 1, "cached within TTL");
    now += NPM_CACHE_MS + 1;
    const fake200 = (async () => { calls++; return Response.json({ version: "1.0.0" }); }) as typeof fetch;
    const r2 = await lookupNpmStatus({ fetchFn: fake200, now: () => now });
    assert.equal(r2.published, true);
    assert.equal(r2.latestVersion, "1.0.0");
  }
  {
    resetNpmStatusCache();
    const boom = (async () => { throw new Error("getaddrinfo ENOTFOUND registry.npmjs.org"); }) as typeof fetch;
    const r = await lookupNpmStatus({ fetchFn: boom, now: () => 5 });
    assert.equal(r.published, null);
    assert.match(r.error ?? "", /ENOTFOUND/);
    resetNpmStatusCache();
    const fiveHundred = (async () => new Response("", { status: 503 })) as typeof fetch;
    const r503 = await lookupNpmStatus({ fetchFn: fiveHundred, now: () => 5 });
    assert.equal(r503.published, null);
    assert.match(r503.error ?? "", /503/);
  }
  // A failing registry does not affect the hosted probe
  {
    resetNpmStatusCache();
    const boom = (async () => { throw new Error("offline"); }) as typeof fetch;
    const s = await getMcpStatus({ fetchFn: boom });
    assert.equal(s.hosted.ok, true);
    assert.equal(s.npm.published, null);
  }

  // Content: snippets are valid JSON where they claim to be, and cover the tools
  for (const c of CLIENT_SETUPS) {
    if (c.language === "json") assert.doesNotThrow(() => JSON.parse(c.snippet), `${c.id} JSON parses`);
    assert.ok(c.steps.length >= 2 && c.steps.every((s) => s.trim().length > 0), `${c.id} has steps`);
  }
  assert.equal(JSON.parse(clientSetupById("cursor")!.snippet).mcpServers.audityxe.args[1], MCP_PACKAGE);
  assert.deepEqual(LOCAL_CONFIG.mcpServers.audityxe.args, ["-y", MCP_PACKAGE]);
  assert.equal(AUDIT_CATEGORIES.length, 6);
  for (const t of TOOLS.filter((t) => t.where === "local")) assert.ok(AGENT_PROMPT.includes(t.name), `agent prompt names ${t.name}`);
  assert.ok(AGENT_PROMPT.includes("0-10"));
  assert.equal(clientSetupById("nope"), undefined);

  // The hosted route file exports the methods Next.js expects
  assert.equal(typeof testRoute.POST, "function");
  assert.equal(typeof testRoute.GET, "function");
  assert.equal(typeof testRoute.DELETE, "function");

  console.log("hosted MCP endpoint and status tests passed");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
