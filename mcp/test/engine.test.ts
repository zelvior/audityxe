import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createAuditService } from "../src/core";
import { createEngineRunner } from "../src/runner";

// A deliberately imperfect local page so the real engine has findings to report.
const PAGE = `<!doctype html><html lang="en"><head><title>x</title></head>
<body><h2>Our product</h2><p>Hi.</p><img src="/a.png"><form><input name="q"></form></body></html>`;

let server: http.Server;
let base = "";

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end("User-agent: *\nAllow: /\n");
    }
    if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(PAGE);
    }
    res.writeHead(404);
    res.end("nope");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

after(() => new Promise<void>((r) => server.close(() => r())));

test("real engine audits a live local page end to end and returns a valid 0-10 result", { timeout: 120_000 }, async () => {
  // Localhost is blocked by default (SSRF guard). The test opts in explicitly.
  const runner = createEngineRunner({ AUDITYXE_MCP_ALLOW_LOCAL: "1" });
  const svc = createAuditService({ runner });
  const result = await svc.audit(base, { crawlMode: "fast" });

  assert.equal(typeof result.overall, "number");
  assert.ok(result.overall >= 0 && result.overall <= 10, `overall ${result.overall} within 0-10`);
  assert.ok(result.categories.length >= 6, "all six categories scored");
  for (const c of result.categories) assert.ok(c.score >= 0 && c.score <= 10, `${c.key} in range`);
  assert.equal(result.crawlMode, "fast");
  assert.ok(result.fixes.length > 0, "imperfect page yields findings");
  for (const f of result.fixes) {
    assert.ok(f.id && f.problem && f.evidence && f.fix, "every finding carries evidence and a fix");
  }

  const prompt = await svc.fixPrompt(base);
  assert.match(prompt, /\S/);
});

test("engine blocks localhost when AUDITYXE_MCP_ALLOW_LOCAL is not set", { timeout: 60_000 }, async () => {
  const svc = createAuditService({ runner: createEngineRunner({}) });
  await assert.rejects(svc.audit(base), /local|private|blocked|not allowed|SSRF|invalid/i);
});
