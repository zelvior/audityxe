import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";

// Spawns the real stdio entry point and speaks JSON-RPC over stdin/stdout,
// exactly as an MCP host (Claude Desktop, Cursor, ...) would.
test("stdio binary completes the MCP handshake and lists tools", async () => {
  const entry = path.join(__dirname, "..", "src", "stdio.js");
  const child = spawn(process.execPath, [entry], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  const pending = new Map<number, (msg: any) => void>();
  child.stdout.on("data", (d) => {
    buf += d.toString();
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) pending.get(msg.id)!(msg);
    }
  });
  const send = (id: number, method: string, params: unknown) =>
    new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 20_000);
      pending.set(id, (m) => { clearTimeout(t); resolve(m); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  try {
    const init = await send(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "stdio-test", version: "0.0.0" },
    });
    assert.equal(init.result.serverInfo.name, "audityxe");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const list = await send(2, "tools/list", {});
    assert.deepEqual(list.result.tools.map((t: any) => t.name).sort(), ["audit_website", "get_fix_prompt"]);
  } finally {
    child.kill();
  }
});
