import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAuditService } from "../src/core";
import { createMcpServer, SERVER_NAME } from "../src/server";
import { makeResult } from "./fixtures";

async function connect(runner: Parameters<typeof createAuditService>[0]["runner"]) {
  const service = createAuditService({ runner });
  const server = createMcpServer(service);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientT);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

const textOf = (r: any) => r.content.map((c: any) => c.text).join("\n");

test("server advertises its name and exactly the two documented tools", async () => {
  const { client, close } = await connect(async (url) => makeResult(url) as any);
  try {
    assert.equal(client.getServerVersion()?.name, SERVER_NAME);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["audit_website", "get_fix_prompt"]);
    const audit = tools.find((t) => t.name === "audit_website")!;
    assert.deepEqual(audit.inputSchema.required, ["url"]);
    assert.ok(audit.inputSchema.properties && "competitor_url" in audit.inputSchema.properties);
    assert.ok(audit.annotations?.readOnlyHint === true);
  } finally {
    await close();
  }
});

test("audit_website returns the score summary as JSON text", async () => {
  let seen: any = null;
  const { client, close } = await connect(async (url, comp, opts) => {
    seen = { url, comp, opts };
    return makeResult(url, 12) as any;
  });
  try {
    const r: any = await client.callTool({
      name: "audit_website",
      arguments: { url: "https://example.com", crawl_mode: "deep" },
    });
    assert.notEqual(r.isError, true);
    const body = JSON.parse(textOf(r));
    assert.equal(body.overall, 6.4);
    assert.equal(body.scale, "0-10");
    assert.equal(body.topFixes.length, 10);
    assert.deepEqual(seen, { url: "https://example.com", comp: undefined, opts: { crawlMode: "deep" } });
  } finally {
    await close();
  }
});

test("audit_website passes the competitor URL through", async () => {
  let comp: any = "unset";
  const { client, close } = await connect(async (url, c) => {
    comp = c;
    return makeResult(url) as any;
  });
  try {
    await client.callTool({ name: "audit_website", arguments: { url: "https://a.com", competitor_url: "https://b.com" } });
    assert.equal(comp, "https://b.com");
  } finally {
    await close();
  }
});

test("invalid arguments are rejected by schema validation before any audit runs", async () => {
  let calls = 0;
  const { client, close } = await connect(async (url) => { calls++; return makeResult(url) as any; });
  try {
    // The SDK reports schema failures either as a thrown error or as an error result, depending on version.
    const outcome = async (call: Promise<any>) => {
      try {
        const r = await call;
        return r.isError === true ? "error" : "ok";
      } catch {
        return "error";
      }
    };
    assert.equal(await outcome(client.callTool({ name: "audit_website", arguments: { url: "https://a.com", crawl_mode: "galaxy" } })), "error");
    assert.equal(await outcome(client.callTool({ name: "get_fix_prompt", arguments: { url: "https://a.com", max_issues: 0 } })), "error");
    assert.equal(await outcome(client.callTool({ name: "audit_website", arguments: {} })), "error");
    assert.equal(calls, 0);
  } finally {
    await close();
  }
});

test("engine failures come back as a tool error the agent can read", async () => {
  const { client, close } = await connect(async () => { throw new Error("Target site is unreachable"); });
  try {
    const r: any = await client.callTool({ name: "audit_website", arguments: { url: "https://down.example" } });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /Audit failed: Target site is unreachable/);
    const p: any = await client.callTool({ name: "get_fix_prompt", arguments: { url: "https://down.example" } });
    assert.equal(p.isError, true);
    assert.match(textOf(p), /Could not build fix prompt/);
  } finally {
    await close();
  }
});

test("get_fix_prompt returns plain text and reuses the audit from audit_website", async () => {
  let calls = 0;
  const { client, close } = await connect(async (url) => { calls++; return makeResult(url, 4) as any; });
  try {
    await client.callTool({ name: "audit_website", arguments: { url: "https://example.com" } });
    const r: any = await client.callTool({ name: "get_fix_prompt", arguments: { url: "https://example.com", max_issues: 2 } });
    assert.notEqual(r.isError, true);
    assert.ok(textOf(r).length > 50);
    assert.equal(calls, 1);
  } finally {
    await close();
  }
});
