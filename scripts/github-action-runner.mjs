import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const actionPath = process.env.AUDITYXE_ACTION_PATH || path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const cliEntry = path.join(actionPath, "cli", "dist", "bin", "audityxe.js");

const url = (process.env.INPUT_URL || "").trim();
if (!url) {
  console.error("Audityxe Action error: `url` input is required.");
  process.exit(2);
}

const minScore = (process.env.INPUT_MIN_SCORE || "0").trim();
const baseline = (process.env.INPUT_BASELINE || "").trim();
const failOnRegression = (process.env.INPUT_FAIL_ON_REGRESSION || "").trim();
const crawlMode = (process.env.INPUT_CRAWL_MODE || "fast").trim();
const sarifFile = (process.env.INPUT_SARIF_FILE || "").trim();
const jsonFile = (process.env.INPUT_JSON_FILE || "").trim();
const fixPromptFile = (process.env.INPUT_FIX_PROMPT_FILE || "").trim();
const commentOnPr = (process.env.INPUT_COMMENT_ON_PR || "false").trim().toLowerCase() === "true";
const githubToken = (process.env.INPUT_GITHUB_TOKEN || "").trim();

const tmpJson = jsonFile || path.join(process.env.RUNNER_TEMP || "/tmp", `audityxe-${Date.now()}.json`);
const args = [url, "--no-color", "--json", "--min-score", minScore];

if (crawlMode === "deep") args.push("--deep");
else if (crawlMode === "max") args.push("--max");
else if (crawlMode === "ultra") args.push("--ultra");

if (baseline) args.push("--baseline", baseline);
if (baseline && failOnRegression !== "") args.push("--fail-on-regression", failOnRegression);
if (sarifFile) args.push("--sarif", sarifFile);

const run = spawnSync(process.execPath, [cliEntry, ...args], { encoding: "utf8" });

let parsed = null;
try {
  parsed = JSON.parse(run.stdout);
  if (jsonFile) {
    fs.mkdirSync(path.dirname(path.resolve(jsonFile)), { recursive: true });
    fs.writeFileSync(path.resolve(jsonFile), JSON.stringify(parsed, null, 2) + "\n", "utf8");
  }
} catch {
  console.error("Audityxe Action: failed to parse CLI JSON output.");
  if (run.stdout) console.error(run.stdout.slice(0, 2000));
  if (run.stderr) console.error(run.stderr.slice(0, 2000));
  process.exit(run.status || 1);
}

// Generate optional AI Fix Prompt file
if (fixPromptFile) {
  const promptRun = spawnSync(process.execPath, [cliEntry, url, "--fix-prompt"], { encoding: "utf8" });
  if (promptRun.status === 0 && promptRun.stdout) {
    fs.mkdirSync(path.dirname(path.resolve(fixPromptFile)), { recursive: true });
    fs.writeFileSync(path.resolve(fixPromptFile), promptRun.stdout, "utf8");
  }
}

const findCat = (key) => (parsed.categories || []).find((c) => c.key === key)?.score ?? "";
const securityGrade = parsed.securityGrade || "";
const diff = parsed.diff || null;

const setOutput = (key, val) => {
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${val ?? ""}\n`, "utf8");
  }
};

setOutput("overall", parsed.overall);
setOutput("security_grade", securityGrade);
setOutput("security_score", findCat("security"));
setOutput("seo_score", findCat("seo"));
setOutput("regression_count", diff ? diff.regressionCount : 0);
setOutput("fixed_count", diff ? diff.fixedCount : 0);

// Build clean Markdown summary for GitHub Step Summary + optional PR comment
const icon = parsed.overall >= 8 ? "🟢" : parsed.overall >= 5 ? "🟡" : "🔴";
const mdLines = [
  `<!-- audityxe-audit-report -->`,
  `## ${icon} Audityxe Audit: \`${parsed.url}\` — **${Number(parsed.overall).toFixed(1)}/10**${securityGrade ? ` (Security Grade: **${securityGrade}**)` : ""}`,
  "",
  "| Category | Score |",
  "| --- | ---: |",
  ...(parsed.categories || []).map((c) => `| ${c.label} | **${Number(c.score).toFixed(1)}/10** |`),
  "",
];

if (diff) {
  const sign = diff.overallDelta > 0 ? "+" : "";
  mdLines.push(
    `### What Changed vs Baseline`,
    `- **Overall Delta**: ${diff.overallBefore.toFixed(1)} → ${diff.overallAfter.toFixed(1)} (**${sign}${diff.overallDelta.toFixed(1)}**)`,
    `- **Newly Fixed**: ${diff.fixedCount} · **Regressions**: ${diff.regressionCount} · **Remaining**: ${diff.stillFailing.length}`,
    ""
  );
  if (diff.regressed.length > 0) {
    mdLines.push("**Regressions:**");
    for (const r of diff.regressed.slice(0, 8)) {
      mdLines.push(`- ❌ [${r.moduleLabel}] ${r.label} (${r.beforeStatus} → ${r.afterStatus})`);
    }
    mdLines.push("");
  }
}

if (parsed.fixes && parsed.fixes.length > 0) {
  mdLines.push("### Top Priority Fixes");
  for (const f of parsed.fixes.slice(0, 5)) {
    mdLines.push(`- **${f.target}** (${f.category}): ${f.problem}`);
  }
  mdLines.push("");
}

const summaryMd = mdLines.join("\n");
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMd + "\n", "utf8");
}

// Optional PR comment (only when triggered in a pull_request workflow with token)
if (commentOnPr && githubToken && process.env.GITHUB_EVENT_PATH && process.env.GITHUB_REPOSITORY) {
  try {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    const prNumber = event.pull_request?.number;
    if (prNumber) {
      const apiBase = process.env.GITHUB_API_URL || "https://api.github.com";
      const listRes = await fetch(`${apiBase}/repos/${process.env.GITHUB_REPOSITORY}/issues/${prNumber}/comments?per_page=50`, {
        headers: { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json" },
      });
      const existing = listRes.ok ? await listRes.json() : [];
      const prev = Array.isArray(existing) ? existing.find((c) => typeof c.body === "string" && c.body.includes("<!-- audityxe-audit-report -->")) : null;
      if (prev?.id) {
        await fetch(`${apiBase}/repos/${process.env.GITHUB_REPOSITORY}/issues/comments/${prev.id}`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
          body: JSON.stringify({ body: summaryMd }),
        });
      } else {
        await fetch(`${apiBase}/repos/${process.env.GITHUB_REPOSITORY}/issues/${prNumber}/comments`, {
          method: "POST",
          headers: { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
          body: JSON.stringify({ body: summaryMd }),
        });
      }
    }
  } catch (err) {
    console.warn("Audityxe Action: skipped PR comment:", err instanceof Error ? err.message : String(err));
  }
}

if (run.stderr) process.stderr.write(run.stderr);
process.stdout.write(summaryMd + "\n");
process.exit(run.status ?? 0);
