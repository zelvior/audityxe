import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuditService, summarizeAudit, validateUrlInput, InputError, TOP_FIXES } from "../src/core";
import { makeResult } from "./fixtures";

test("validateUrlInput trims, rejects empty, non-string, and oversized input", () => {
  assert.equal(validateUrlInput("  https://example.com  "), "https://example.com");
  assert.throws(() => validateUrlInput(""), InputError);
  assert.throws(() => validateUrlInput("   "), InputError);
  assert.throws(() => validateUrlInput(42), InputError);
  assert.throws(() => validateUrlInput(undefined), InputError);
  assert.throws(() => validateUrlInput("https://a.com/" + "x".repeat(3000)), /too long/);
});

test("summarizeAudit keeps the score contract and caps the findings list", () => {
  const s = summarizeAudit(makeResult("https://example.com/", 25));
  assert.equal(s.url, "https://example.com/");
  assert.equal(s.overall, 6.4);
  assert.equal(s.scale, "0-10");
  assert.equal(s.securityGrade, "B");
  assert.equal(s.findingCount, 25);
  assert.equal(s.topFixes.length, TOP_FIXES);
  assert.deepEqual(Object.keys(s.topFixes[0]).sort(), ["category", "evidence", "fix", "id", "problem", "target"]);
  assert.match(s.note, /get_fix_prompt/);
});

test("summarizeAudit reports when everything fits and tolerates a missing security grade", () => {
  const r = makeResult("https://example.com/", 2) as any;
  delete r.securityGrade;
  const s = summarizeAudit(r);
  assert.equal(s.securityGrade, null);
  assert.equal(s.topFixes.length, 2);
  assert.match(s.note, /All findings/);
});

test("service caches per (mode, url, competitor) and expires after the TTL", async () => {
  let calls = 0;
  let clock = 1_000;
  const svc = createAuditService({
    ttlMs: 500,
    now: () => clock,
    runner: async (url, _c, { crawlMode }) => {
      calls++;
      return makeResult(url) as any;
    },
  });
  await svc.audit("https://example.com");
  await svc.audit("https://example.com");
  assert.equal(calls, 1, "second call served from cache");
  await svc.audit("https://example.com", { crawlMode: "deep" });
  assert.equal(calls, 2, "different crawl mode is a different cache key");
  await svc.audit("https://example.com", { competitorUrl: "https://rival.com" });
  assert.equal(calls, 3, "competitor is part of the cache key");
  clock += 501;
  await svc.audit("https://example.com");
  assert.equal(calls, 4, "expired entry re-runs the audit");
});

test("fixPrompt reuses a cached audit and returns the engine prompt text", async () => {
  let calls = 0;
  const svc = createAuditService({
    runner: async (url) => {
      calls++;
      return makeResult(url) as any;
    },
  });
  await svc.audit("https://example.com");
  const prompt = await svc.fixPrompt("https://example.com", { maxIssues: 2 });
  assert.equal(calls, 1, "fix prompt reused the cached audit");
  assert.equal(typeof prompt, "string");
  assert.ok(prompt.length > 50);
  assert.match(prompt, /example\.com/);
});

test("runner errors propagate and are not cached", async () => {
  let calls = 0;
  const svc = createAuditService({
    runner: async () => {
      calls++;
      if (calls === 1) throw new Error("DNS lookup failed");
      return makeResult() as any;
    },
  });
  await assert.rejects(svc.audit("https://nope.invalid"), /DNS lookup failed/);
  const ok = await svc.audit("https://nope.invalid");
  assert.equal(ok.overall, 6.4);
  assert.equal(calls, 2);
});

test("service rejects bad input before calling the engine", async () => {
  let calls = 0;
  const svc = createAuditService({ runner: async () => { calls++; return makeResult() as any; } });
  await assert.rejects(svc.audit(""), InputError);
  await assert.rejects(svc.audit("https://a.com", { competitorUrl: " " }), InputError);
  assert.equal(calls, 0);
});
