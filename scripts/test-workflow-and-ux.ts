import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { AddressInfo } from "node:net";
import { AuditResult } from "../lib/types";
import { EMPTY_PAGESPEED_SUMMARY } from "../lib/pagespeed";
import { buildAuditExportPayload } from "../lib/export-payload";
import { buildAiFixPrompt, estimateFixScoreGain } from "../lib/ai-fix-prompt";
import { diffAuditResults, unwrapAuditResultJson } from "../lib/audit-diff";
import { buildSarifReport } from "../lib/sarif-export";
import { buildShareableReportUrl, decodeSharedReport, encodeSharedReport } from "../lib/share-report";
import {
  AuditListItem,
  extractAuditHistoryMeta,
  normalizeAuditHostname,
  summarizeUserSiteHistory,
} from "../lib/audit-log";

const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_ENTRY = path.join(REPO_ROOT, "cli", "dist", "bin", "audityxe.js");
const ACTION_RUNNER = path.join(REPO_ROOT, "scripts", "github-action-runner.mjs");
const SCHEMA_PATH = path.join(REPO_ROOT, "schemas", "audit-export.schema.json");

function makeSampleResult(overrides: Partial<AuditResult> = {}): AuditResult {
  return {
    url: "https://sample.example",
    overall: 7.4,
    verdict: "Solid foundation with a few high-impact security wins.",
    crawlMode: "fast",
    securityGrade: "B",
    categories: [
      { key: "security", label: "Security", score: 6.2 },
      { key: "seo", label: "SEO", score: 8.1 },
      { key: "uiux", label: "UI/UX", score: 7.6 },
      { key: "cro", label: "CRO", score: 7.2 },
      { key: "messaging", label: "Messaging", score: 7.8 },
      { key: "brand", label: "Brand", score: 7.5 },
    ],
    fixes: [
      {
        id: "fix-hsts",
        category: "Security",
        target: "Strict-Transport-Security",
        problem: "Missing HSTS header.",
        evidence: "No strict-transport-security header",
        fix: "Add HSTS header with max-age=31536000; includeSubDomains; preload.",
        snippet: "Strict-Transport-Security: max-age=31536000; includeSubDomains; preload",
        language: "http",
      },
      {
        id: "fix-alt",
        category: "UI/UX",
        target: "Image alt attributes",
        problem: "3 images missing alt attribute.",
        evidence: "3/10 images missing alt",
        fix: "Add descriptive alt text to non-decorative images.",
        snippet: '<img src="/hero.webp" alt="Team working together">',
        language: "html",
      },
    ],
    xPost: "",
    linkedinPost: "",
    banner: {
      headline: "sample.example scored 7.4/10",
      tagline: "Solid foundation",
      accentWord: "7.4/10",
      layout: "centered-badge",
    },
    modules: [
      {
        id: "security-posture",
        label: "Web Security Posture",
        status: "warning",
        score: 6.2,
        summary: "Security Grade B",
        findings: [
          { label: "Missing HSTS header", status: "fail", severity: "high", detail: "No HSTS header found.", evidence: "absent" },
          { label: "CORS safe", status: "pass", detail: "No permissive CORS." },
          { label: "TLS probe timed out", status: "warn", severity: "low", detail: "Timed out.", unverifiable: true },
        ],
      },
      {
        id: "accessibility",
        label: "Accessibility & Semantic HTML",
        status: "warning",
        score: 7.5,
        summary: "3 images missing alt",
        findings: [
          { label: "Images missing alt", status: "warn", severity: "medium", detail: "3 images missing alt.", evidence: "3 images" },
          { label: "Language attribute set (en)", status: "pass", detail: "lang=en" },
        ],
      },
    ],
    pageSpeed: {
      ...EMPTY_PAGESPEED_SUMMARY,
      attempted: true,
      finalScreenshotDataUrl: "data:image/jpeg;base64," + "A".repeat(5000),
    },
    crux: {
      available: false,
      reason: "not_configured",
      origin: null,
      url: null,
      scope: null,
      collectionPeriod: null,
      metrics: [],
    },
    ...overrides,
  };
}

function runCli(args: string[], timeoutMs = 25000): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, NO_COLOR: "1" },
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`CLI timed out: ${args.join(" ")}`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function main() {
  let passed = 0;
  const pass = (name: string) => {
    passed++;
    console.log(`  ✓ ${name}`);
  };

  console.log("\n=== 1. AI Fix Prompt & Score Impact Estimator ===");
  {
    const sample = makeSampleResult();
    const fullPrompt = buildAiFixPrompt(sample);
    assert.match(fullPrompt, /# Fix Audityxe Audit Findings for https:\/\/sample\.example/);
    assert.match(fullPrompt, /7\.4\/10/);
    assert.match(fullPrompt, /Security Grade: B/);
    assert.match(fullPrompt, /Strict-Transport-Security: max-age=31536000/);
    assert.doesNotMatch(fullPrompt, /TLS probe timed out/, "Unverifiable findings must not appear in AI fix prompt");

    const remainingPrompt = buildAiFixPrompt(sample, { completedFixIds: ["fix-hsts"] });
    assert.doesNotMatch(remainingPrompt, /Strict-Transport-Security: max-age=31536000/);
    assert.match(remainingPrompt, /Image alt attributes/);

    const hstsGain = estimateFixScoreGain(sample.fixes[0], sample);
    const altGain = estimateFixScoreGain(sample.fixes[1], sample);
    assert.ok(hstsGain >= 0.2 && hstsGain <= 2.0);
    assert.ok(altGain >= 0.1 && altGain <= 2.0);
    assert.ok(hstsGain >= altGain, "High-severity security fix should estimate higher or equal gain than medium UI fix");
    pass("buildAiFixPrompt generates Cursor/Claude-ready remediation prompt and respects completedFixIds; estimateFixScoreGain is bounded & proportional");
  }

  console.log("\n=== 2. Audit Diff ('What Changed?') & Unwrap Helper ===");
  {
    const before = makeSampleResult();
    const after = makeSampleResult({
      overall: 8.3,
      securityGrade: "A",
      categories: [
        { key: "security", label: "Security", score: 9.0 },
        { key: "seo", label: "SEO", score: 8.1 },
        { key: "uiux", label: "UI/UX", score: 7.6 },
        { key: "cro", label: "CRO", score: 7.2 },
        { key: "messaging", label: "Messaging", score: 7.8 },
        { key: "brand", label: "Brand", score: 7.5 },
      ],
      modules: [
        {
          id: "security-posture",
          label: "Web Security Posture",
          status: "good",
          score: 9.0,
          summary: "Security Grade A",
          findings: [
            { label: "Missing HSTS header", status: "pass", detail: "HSTS enabled." },
            { label: "CORS safe", status: "pass", detail: "No permissive CORS." },
            { label: "Server version disclosed", status: "fail", severity: "medium", detail: "Server: nginx/1.24.0", evidence: "nginx/1.24.0" },
          ],
        },
        {
          id: "accessibility",
          label: "Accessibility & Semantic HTML",
          status: "warning",
          score: 7.5,
          summary: "3 images missing alt",
          findings: [
            { label: "Images missing alt", status: "warn", severity: "medium", detail: "3 images missing alt.", evidence: "3 images" },
            { label: "Language attribute set (en)", status: "pass", detail: "lang=en" },
          ],
        },
      ],
    });

    const diff = diffAuditResults(before, after);
    assert.equal(diff.overallDelta, 0.9);
    assert.equal(diff.securityGradeBefore, "B");
    assert.equal(diff.securityGradeAfter, "A");
    assert.equal(diff.fixedCount, 1);
    assert.equal(diff.regressionCount, 1);
    assert.equal(diff.stillFailing.length, 1);
    assert.equal(diff.fixed[0].label, "Missing HSTS header");
    assert.equal(diff.regressed[0].label, "Server version disclosed");

    // unwrapAuditResultJson handles raw, ExportPayload, and CLI wrapper
    const raw = unwrapAuditResultJson(before);
    const exported = unwrapAuditResultJson(buildAuditExportPayload(before));
    const cliWrapped = unwrapAuditResultJson({ ok: true, result: before });
    assert.equal(raw.url, "https://sample.example");
    assert.equal(exported.overall, 7.4);
    assert.equal(cliWrapped.securityGrade, "B");
    pass("diffAuditResults computes exact deltas/fixed/regressed; unwrapAuditResultJson handles all 3 JSON formats");
  }

  console.log("\n=== 3. SARIF 2.1.0 Export ===");
  {
    const sarif = buildSarifReport(makeSampleResult());
    assert.equal(sarif.version, "2.1.0");
    assert.match(sarif.$schema, /sarif-2\.1\.0/);
    assert.equal(sarif.runs.length, 1);
    assert.equal(sarif.runs[0].tool.driver.name, "Audityxe");
    assert.ok(sarif.runs[0].tool.driver.rules.length >= 2);
    // Unverifiable finding excluded -> exactly 2 results (fail HSTS + warn images missing alt)
    assert.equal(sarif.runs[0].results.length, 2);
    assert.ok(sarif.runs[0].results.some((r) => r.level === "error" && /hsts/i.test(r.ruleId)));
    assert.ok(sarif.runs[0].results.some((r) => r.level === "warning" && /missing-alt/i.test(r.ruleId)));
    assert.equal(sarif.runs[0].properties.securityGrade, "B");
    pass("buildSarifReport emits valid SARIF 2.1.0 with security-severity, rule IDs, and unverified filtering");
  }

  console.log("\n=== 4. Privacy-Preserving Shareable Report (#r=...) & OG URL ===");
  {
    const original = makeSampleResult();
    const encoded = encodeSharedReport(original);
    assert.ok(encoded.length > 20 && encoded.length < 15000, `Unexpected encoded length: ${encoded.length}`);

    const decoded = decodeSharedReport(`#r=${encoded}`);
    assert.ok(decoded);
    assert.equal(decoded!.url, original.url);
    assert.equal(decoded!.overall, original.overall);
    assert.equal(decoded!.securityGrade, "B");
    assert.equal(decoded!.categories.length, 6);
    assert.equal(decoded!.fixes.length, 2);
    assert.equal(decoded!.modules.length, 2);
    assert.ok(!decoded!.pageSpeed.finalScreenshotDataUrl, "Bulky base64 screenshots must be stripped");

    assert.equal(decodeSharedReport("#r=not-valid-compressed-data"), null);

    const share = buildShareableReportUrl("https://audityxe.xyz/", original);
    assert.ok(share.shareUrl.startsWith("https://audityxe.xyz/#r="));
    assert.ok(share.ogImageUrl.startsWith("https://audityxe.xyz/api/og?"));
    assert.ok(share.ogImageUrl.includes("u=https%3A%2F%2Fsample.example"));
    assert.ok(share.ogImageUrl.includes("s=7.4"));
    assert.ok(share.ogImageUrl.includes("g=B"));
    pass("encodeSharedReport/decodeSharedReport lossless round-trip (strips screenshots), malformed returns null, OG URL built cleanly");
  }

  console.log("\n=== 5. Versioned Export Payload vs Published JSON Schema ===");
  {
    const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));
    const payload = buildAuditExportPayload(makeSampleResult());
    for (const reqKey of schema.required) {
      assert.ok(reqKey in payload, `Missing top-level key required by JSON Schema: ${reqKey}`);
    }
    assert.ok(schema.properties.schemaVersion.enum.includes(payload.schemaVersion));
    assert.equal(payload.meta.tool, "Audityxe");
    assert.ok(Number.isFinite(Date.parse(payload.meta.generatedAt)));
    assert.ok(["fast", "deep", "max", "ultra"].includes(payload.meta.crawlMode));
    assert.ok(["A+", "A", "B", "C", "D", "F", null].includes(payload.securityGrade));
    for (const reqSumKey of schema.properties.summary.required) {
      assert.ok(reqSumKey in payload.summary, `Missing summary.${reqSumKey}`);
    }
    for (const mod of payload.modules) {
      for (const reqModKey of schema.properties.modules.items.required) {
        assert.ok(reqModKey in mod, `Missing module.${reqModKey}`);
      }
    }
    pass("buildAuditExportPayload strictly conforms to schemas/audit-export.schema.json");
  }

  console.log("\n=== 6. Hosted Score History Summarizer (Firestore Aggregation Logic) ===");
  {
    assert.equal(normalizeAuditHostname("https://WWW.Example.COM/pricing?a=1"), "example.com");
    assert.equal(normalizeAuditHostname("audityxe.xyz"), "audityxe.xyz");

    const makeItem = (id: string, url: string, score: number, createdAt: string, securityGrade = "B"): AuditListItem => ({
      id,
      url,
      hostname: normalizeAuditHostname(url),
      uid: "u1",
      email: "user@example.com",
      plan: "free",
      score,
      securityGrade,
      categoryScores: { security: score, seo: 8.0 },
      issueCounts: { critical: 1, warning: 2, pass: 15, unverified: 0 },
      previousScore: null,
      scoreDelta: null,
      fixedCount: null,
      regressedCount: null,
      status: "success",
      error: null,
      createdAt,
    });

    const summaries = summarizeUserSiteHistory([
      makeItem("a1", "https://example.com", 6.5, "2026-12-01T10:00:00.000Z", "C"),
      makeItem("a2", "https://www.example.com/pricing", 8.2, "2026-12-10T10:00:00.000Z", "A"),
      makeItem("b1", "https://other.org", 7.0, "2026-12-05T10:00:00.000Z", "B"),
      { ...makeItem("f1", "https://example.com", 0, "2026-12-11T10:00:00.000Z"), status: "failed", score: null },
    ]);

    assert.equal(summaries.length, 2);
    assert.equal(summaries[0].hostname, "example.com");
    assert.equal(summaries[0].latestScore, 8.2);
    assert.equal(summaries[0].previousScore, 6.5);
    assert.equal(summaries[0].scoreDelta, 1.7);
    assert.equal(summaries[0].bestScore, 8.2);
    assert.equal(summaries[0].auditCount, 2);
    assert.equal(summaries[0].timeline.length, 2);
    assert.equal(summaries[1].hostname, "other.org");
    assert.equal(summaries[1].scoreDelta, null);
    pass("summarizeUserSiteHistory groups www/non-www hosts, sorts by recency, computes deltas & ignores failed runs");
  }

  console.log("\n=== 7. Compiled CLI & GitHub Action Runner End-to-End ===");
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "audityxe-workflow-test-"));
    const server = http.createServer((req, res) => {
      const p = (req.url || "/").split("?")[0];
      if (req.method === "OPTIONS") {
        res.writeHead(200, { Allow: "GET, HEAD" });
        res.end();
        return;
      }
      if (p === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff" });
        res.end(`<!DOCTYPE html><html lang="en"><head><title>CLI Workflow Test Site Title</title><meta name="description" content="Local test server for CLI baseline, diff, sarif, fix-prompt, and GitHub Action runner."><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>Workflow Fixture</h1><p>${"Fast deterministic website testing without external dependencies or rate limits. ".repeat(6)}</p></main></body></html>`);
        return;
      }
      if (p === "/robots.txt") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("User-agent: *\nAllow: /\n");
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/`;

    try {
      // --fix-prompt
      const promptRes = await runCli([baseUrl, "--fix-prompt"]);
      assert.equal(promptRes.code, 0, promptRes.stderr);
      assert.match(promptRes.stdout, /# Fix Audityxe Audit Findings/);
      pass("CLI --fix-prompt prints ready-to-paste AI fix prompt and exits 0");

      // --sarif & --export
      const sarifPath = path.join(tmpDir, "out.sarif");
      const exportPath = path.join(tmpDir, "export.json");
      const sarifCli = await runCli([baseUrl, "--sarif", sarifPath, "--export", exportPath, "--json"]);
      assert.equal(sarifCli.code, 0, sarifCli.stderr);
      const sarifJson = JSON.parse(fs.readFileSync(sarifPath, "utf8"));
      assert.equal(sarifJson.version, "2.1.0");
      const expJson = JSON.parse(fs.readFileSync(exportPath, "utf8"));
      assert.equal(expJson.schemaVersion, "1.1");
      assert.ok(typeof expJson.overall === "number");
      pass("CLI --sarif writes SARIF 2.1.0 and --export writes schemaVersion 1.1 JSON");

      // Offline --diff <before.json> <after.json> (zero network calls!)
      const beforePath = path.join(tmpDir, "before.json");
      const afterPath = path.join(tmpDir, "after.json");
      const baseAudit = JSON.parse(sarifCli.stdout);
      const improvedAudit = { ...baseAudit, overall: Math.min(10, Math.round((baseAudit.overall + 1.2) * 10) / 10) };
      fs.writeFileSync(beforePath, JSON.stringify(baseAudit, null, 2));
      fs.writeFileSync(afterPath, JSON.stringify(improvedAudit, null, 2));

      const diffCli = await runCli(["--diff", beforePath, afterPath, "--json"]);
      assert.equal(diffCli.code, 0, diffCli.stderr);
      const diffParsed = JSON.parse(diffCli.stdout);
      assert.equal(diffParsed.schemaVersion, "1.1");
      assert.ok(diffParsed.diff.overallDelta > 0);
      pass("CLI --diff <before.json> <after.json> computes offline What Changed? JSON cleanly");

      // --baseline & --fail-on-regression (passing when improved / equal, failing on regression)
      const goodBase = await runCli([baseUrl, "--baseline", beforePath, "--fail-on-regression", "0", "--no-color"]);
      assert.equal(goodBase.code, 0, goodBase.stderr);
      assert.match(goodBase.stdout, /What Changed\?/);

      const tooHighBasePath = path.join(tmpDir, "higher-baseline.json");
      fs.writeFileSync(tooHighBasePath, JSON.stringify({ ...baseAudit, overall: 9.9 }));
      const regFail = await runCli([baseUrl, "--baseline", tooHighBasePath, "--fail-on-regression", "0", "--no-color"]);
      assert.equal(regFail.code, 1, "Expected exit 1 when score regresses below baseline");
      assert.match(regFail.stderr, /regression gate triggered/);
      pass("CLI --baseline & --fail-on-regression 0 enforce CI regression gates accurately");

      // GitHub Action runner end-to-end
      const ghOutFile = path.join(tmpDir, "gh-output.txt");
      const ghSumFile = path.join(tmpDir, "gh-summary.md");
      const actSarif = path.join(tmpDir, "action.sarif");
      const actJson = path.join(tmpDir, "action.json");
      const actPrompt = path.join(tmpDir, "action-prompt.md");
      const actRun = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [ACTION_RUNNER], {
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            AUDITYXE_ACTION_PATH: REPO_ROOT,
            INPUT_URL: baseUrl,
            INPUT_MIN_SCORE: "0",
            INPUT_BASELINE: beforePath,
            INPUT_FAIL_ON_REGRESSION: "1.0",
            INPUT_CRAWL_MODE: "fast",
            INPUT_SARIF_FILE: actSarif,
            INPUT_JSON_FILE: actJson,
            INPUT_FIX_PROMPT_FILE: actPrompt,
            INPUT_COMMENT_ON_PR: "false",
            GITHUB_OUTPUT: ghOutFile,
            GITHUB_STEP_SUMMARY: ghSumFile,
          },
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => (stdout += d.toString()));
        child.stderr.on("data", (d) => (stderr += d.toString()));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stdout, stderr }));
      });
      assert.equal(actRun.code, 0, `Action runner failed: ${actRun.stderr}`);
      const ghOut = fs.readFileSync(ghOutFile, "utf8");
      assert.match(ghOut, /overall=/);
      assert.match(ghOut, /security_grade=/);
      assert.match(ghOut, /regression_count=/);
      assert.match(fs.readFileSync(ghSumFile, "utf8"), /Audityxe Audit:/);
      assert.equal(JSON.parse(fs.readFileSync(actSarif, "utf8")).version, "2.1.0");
      assert.equal(JSON.parse(fs.readFileSync(actJson, "utf8")).schemaVersion, "1.1");
      assert.match(fs.readFileSync(actPrompt, "utf8"), /# Fix Audityxe Audit Findings/);
      pass("GitHub Action runner (scripts/github-action-runner.mjs) executes end-to-end with outputs, summary, SARIF, JSON, and fix prompt");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  console.log(`\nALL ${passed} WORKFLOW & UX TEST SUITES PASSED!\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
