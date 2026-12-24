import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";

const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_ENTRY = path.join(REPO_ROOT, "cli", "dist", "bin", "audityxe.js");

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
      reject(new Error(`CLI timed out for args: ${args.join(" ")}`));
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

  console.log("\n=== CLI Binary Integration Tests (cli/dist/index.js) ===");

  // Start a clean local HTTP fixture server
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (req.method === "OPTIONS") {
      res.writeHead(200, { Allow: "GET, HEAD" });
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (urlPath === "/") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'self'; frame-ancestors 'self'",
        "referrer-policy": "strict-origin-when-cross-origin",
      });
      res.end(`<!DOCTYPE html><html lang="en"><head>
        <title>Audityxe CLI Local Fixture Website Title</title>
        <meta name="description" content="A clean local HTTP fixture server used to verify the compiled Audityxe CLI binary end to end.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="icon" href="/favicon.svg" type="image/svg+xml">
        <link rel="canonical" href="http://127.0.0.1/">
        <meta property="og:title" content="CLI Fixture">
        <meta property="og:description" content="CLI fixture description">
        <meta property="og:image" content="https://cdn.example/og.png">
      </head><body>
        <h1>Audityxe CLI Local Fixture</h1>
        <main>
          <p>${"We build clean fast tools for teams who want clear audits without false positives. Every page loads fast and stays easy to read. ".repeat(6)}</p>
          <a href="/about">About Us</a>
        </main>
      </body></html>`);
      return;
    }
    if (urlPath === "/about") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html><html lang="en"><head><title>About Our Local Fixture Team</title><meta name="description" content="Learn about the local fixture server and how it verifies Audityxe CLI behavior reliably."></head><body><h1>About Us</h1><p>${"Our local test fixture site confirms accurate CLI scoring and zero false alerts. ".repeat(8)}</p></body></html>`);
      return;
    }
    if (urlPath === "/favicon.svg") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>`);
      return;
    }
    if (urlPath === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    res.writeHead(404, { "content-type": "text/html" });
    res.end("<!DOCTYPE html><html><head><title>Not Found</title></head><body>404</body></html>");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}/`;

  try {
    // 1) --version & --help
    const ver = await runCli(["--version"]);
    assert.equal(ver.code, 0);
    assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+$/);
    pass("--version prints semver and exits 0");

    const help = await runCli(["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /--ultra/);
    assert.match(help.stdout, /--min-score/);
    assert.match(help.stdout, /--baseline/);
    assert.match(help.stdout, /--fail-on-regression/);
    assert.match(help.stdout, /--diff/);
    assert.match(help.stdout, /--sarif/);
    assert.match(help.stdout, /--fix-prompt/);
    assert.match(help.stdout, /0-10/);
    pass("--help documents --ultra, --min-score, --baseline, --diff, --sarif, --fix-prompt, and 0-10 scale");

    // 2) Plain-text formatted report (/10 scale, n/a for unverifiable TLS/DNS modules on localhost, no crash!)
    const report = await runCli([baseUrl, "--no-color"]);
    assert.equal(report.code, 0, `Expected exit 0, stderr=${report.stderr}`);
    assert.match(report.stdout, /Overall score: \d+\.\d\/10/);
    assert.match(report.stdout, /Categories \(0–10\)/);
    assert.match(report.stdout, /\(n\/a\/10\)/);
    pass("Formatted report prints /10 scale and n/a/10 cleanly for unverifiable local TLS/DNS");

    // 3) --json output & --compare to broken URL surfaces competitor.error cleanly
    const jsonRun = await runCli([baseUrl, "--compare", "http://127.0.0.1:1/unreachable", "--json"]);
    assert.equal(jsonRun.code, 0, `Expected exit 0, stderr=${jsonRun.stderr}`);
    const parsed = JSON.parse(jsonRun.stdout);
    assert.ok(typeof parsed.overall === "number" && parsed.overall >= 0 && parsed.overall <= 10);
    assert.equal(parsed.crawlMode, "fast");
    assert.ok(Array.isArray(parsed.modules) && parsed.modules.length >= 8);
    assert.ok(parsed.competitor && typeof parsed.competitor.error === "string" && parsed.competitor.error.length > 0);
    pass("--json outputs valid AuditResult JSON with competitor.error surfaced cleanly");

    // 4) --min-score passing vs failing CI gate
    const gateFail = await runCli([baseUrl, "--min-score", "10.1"]);
    // 10.1 is invalid (>10) -> exit code 2!
    assert.equal(gateFail.code, 2);
    assert.match(gateFail.stderr, /between 0 and 10/);

    const gateImpossible = await runCli([baseUrl, "--min-score", "9.9", "--no-color"]);
    assert.equal(gateImpossible.code, 1, "Expected exit 1 when score < --min-score");
    assert.match(gateImpossible.stderr, /below --min-score 9\.9/);

    const gatePass = await runCli([baseUrl, "--min-score", "0", "--no-color"]);
    assert.equal(gatePass.code, 0, "Expected exit 0 when score >= --min-score");
    pass("--min-score validates 0-10 range and enforces CI exit codes accurately");

    // 5) --deep crawl mode crawls /about page cleanly
    const deepRun = await runCli([baseUrl, "--deep", "--json"]);
    assert.equal(deepRun.code, 0, `Expected exit 0, stderr=${deepRun.stderr}`);
    const deepJson = JSON.parse(deepRun.stdout);
    assert.equal(deepJson.crawlMode, "deep");
    pass("--deep mode runs end-to-end and reports crawlMode='deep'");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nALL ${passed} CLI INTEGRATION TESTS PASSED!\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
