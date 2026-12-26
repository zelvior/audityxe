import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  githubAppConfigFromEnv, createAppJwt, getInstallationToken, openAutoFixPr, postCommitStatus,
  previewStatusFor, GitHubError, MAX_FILES_PER_PR, type FetchFn, type GitHubAppConfig,
} from "../lib/github-app";
import { aiCrawlerAccess, scoreAgentReadiness } from "../lib/agent-readiness";
import { mapFindingsToCompliance } from "../lib/compliance-map";
import { buildHistory, sparklinePath } from "../lib/score-history";
import { signBadge, verifyBadge, BADGE_MAX_AGE_MS } from "../lib/badge-signing";
import { rankHosts, compareToCompetitors, regressions } from "../lib/competitors";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const cfg: GitHubAppConfig = { appId: "424242", privateKey };
const SHA = "a".repeat(40);
const NOW = 1_800_000_000;

interface Call { method: string; path: string; auth: string | null; body: any }

/** Scripted GitHub API: routes by "METHOD path-prefix"; records every call. */
function fakeGitHub(routes: Record<string, (body: any) => { status: number; json?: unknown }>) {
  const calls: Call[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, path: u.pathname + u.search, auth: headers.authorization ?? null, body });
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(" ");
      return m === method && (u.pathname + u.search).startsWith(p);
    });
    if (!key) return new Response(JSON.stringify({ message: "no route" }), { status: 599 });
    const r = routes[key](body);
    return new Response(r.json === undefined ? "" : JSON.stringify(r.json), { status: r.status });
  };
  return { fetchFn, calls };
}

const TOKEN_ROUTE = "POST /app/installations/";
const tokenOk = () => ({ status: 201, json: { token: "ghs_test_token" } });

async function run() {
  // ---------- GitHub App config ----------
  {
    assert.equal(githubAppConfigFromEnv({}), null, "disabled without config");
    const c = githubAppConfigFromEnv({ GITHUB_APP_ID: "424242", GITHUB_APP_PRIVATE_KEY: "-----BEGIN X-----\\nabc\\n-----END X-----" });
    assert.ok(c && c.privateKey.includes("\nabc\n"), "escaped newlines are restored");
    assert.throws(() => githubAppConfigFromEnv({ GITHUB_APP_ID: "abc; rm", GITHUB_APP_PRIVATE_KEY: "x" }), /numeric/);
    console.log("ok  github app config from env");
  }

  // ---------- JWT ----------
  {
    const jwt = createAppJwt("424242", privateKey, NOW);
    const [h, p, s] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    assert.equal(JSON.parse(Buffer.from(h, "base64url").toString()).alg, "RS256");
    assert.equal(claims.iss, "424242");
    assert.ok(claims.exp - claims.iat <= 600, "JWT lifetime within GitHub's 10-minute limit");
    const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"));
    assert.ok(ok, "signature verifies with the App's public key");
    console.log("ok  App JWT is RS256 and verifiable");
  }

  // ---------- installation token ----------
  {
    const gh = fakeGitHub({ [TOKEN_ROUTE]: tokenOk });
    const t = await getInstallationToken(cfg, "99", gh.fetchFn, NOW);
    assert.equal(t, "ghs_test_token");
    assert.equal(gh.calls[0].method, "POST");
    assert.equal(gh.calls[0].path, "/app/installations/99/access_tokens");
    assert.ok(gh.calls[0].auth?.startsWith("Bearer ey"), "token request uses the App JWT");
    await assert.rejects(getInstallationToken(cfg, "99; drop", gh.fetchFn, NOW), /numeric/);
    console.log("ok  installation token exchange");
  }

  // ---------- auto-PR: happy path with an existing file ----------
  {
    const gh = fakeGitHub({
      [TOKEN_ROUTE]: tokenOk,
      "GET /repos/zelvior/audityxe/git/ref/heads/main": () => ({ status: 200, json: { object: { sha: SHA } } }),
      "POST /repos/zelvior/audityxe/git/refs": () => ({ status: 201, json: {} }),
      "GET /repos/zelvior/audityxe/contents/public/robots.txt": () => ({ status: 200, json: { sha: "b".repeat(40) } }),
      "GET /repos/zelvior/audityxe/contents/public/llms.txt": () => ({ status: 404, json: { message: "Not Found" } }),
      "PUT /repos/zelvior/audityxe/contents/": () => ({ status: 200, json: {} }),
      "POST /repos/zelvior/audityxe/pulls": () => ({ status: 201, json: { number: 42, html_url: "https://github.com/zelvior/audityxe/pull/42" } }),
    });
    const pr = await openAutoFixPr(cfg, {
      owner: "zelvior", repo: "audityxe", installationId: "99", baseBranch: "main", headBranch: "audityxe/fix-robots",
      title: "Audityxe: fix AI crawler access", body: "Automated fix.",
      files: [{ path: "public/robots.txt", content: "User-agent: *\nAllow: /\n" }, { path: "public/llms.txt", content: "# Site\n" }],
    }, gh.fetchFn, NOW);
    assert.equal(pr.number, 42);
    assert.equal(pr.url, "https://github.com/zelvior/audityxe/pull/42");
    const seq = gh.calls.map((c) => `${c.method} ${c.path.split("?")[0]}`);
    assert.deepEqual(seq, [
      "POST /app/installations/99/access_tokens",
      "GET /repos/zelvior/audityxe/git/ref/heads/main",
      "POST /repos/zelvior/audityxe/git/refs",
      "GET /repos/zelvior/audityxe/contents/public/robots.txt",
      "PUT /repos/zelvior/audityxe/contents/public/robots.txt",
      "GET /repos/zelvior/audityxe/contents/public/llms.txt",
      "PUT /repos/zelvior/audityxe/contents/public/llms.txt",
      "POST /repos/zelvior/audityxe/pulls",
    ]);
    const put = gh.calls.find((c) => c.method === "PUT" && c.path.endsWith("robots.txt"))!;
    assert.equal(put.body.sha, "b".repeat(40), "existing file is updated with its blob sha");
    assert.equal(Buffer.from(put.body.content, "base64").toString(), "User-agent: *\nAllow: /\n");
    assert.equal(put.body.branch, "audityxe/fix-robots");
    const newFile = gh.calls.find((c) => c.method === "PUT" && c.path.endsWith("llms.txt"))!;
    assert.equal(newFile.body.sha, undefined, "new file has no sha");
    const refCall = gh.calls.find((c) => c.method === "POST" && c.path.endsWith("/git/refs"))!;
    assert.deepEqual(refCall.body, { ref: "refs/heads/audityxe/fix-robots", sha: SHA });
    console.log("ok  auto-PR: branch, commits, and PR in the right order");
  }

  // ---------- auto-PR: validation and failure ----------
  {
    const gh = fakeGitHub({ [TOKEN_ROUTE]: tokenOk });
    const base = { owner: "zelvior", repo: "audityxe", installationId: "99", baseBranch: "main", headBranch: "fix/x", title: "t", body: "b" };
    const bad = [
      { ...base, owner: "bad owner" },
      { ...base, repo: ".." },
      { ...base, headBranch: "../evil" },
      { ...base, headBranch: "x.lock/../y" },
      { ...base, files: [{ path: "../etc/passwd", content: "x" }] },
      { ...base, files: [{ path: "/abs", content: "x" }] },
      { ...base, files: [{ path: "a//b", content: "x" }] },
      { ...base, files: [] },
      { ...base, files: Array.from({ length: MAX_FILES_PER_PR + 1 }, (_, i) => ({ path: `f${i}.txt`, content: "x" })) },
      { ...base, files: [{ path: "big.txt", content: "x".repeat(200_001) }] },
      { ...base, title: "" },
    ];
    for (const input of bad) {
      await assert.rejects(openAutoFixPr(cfg, input as any, gh.fetchFn, NOW), Error, JSON.stringify(input).slice(0, 80));
    }
    assert.equal(gh.calls.length, 0, "no network call happens for invalid input");

    const failing = fakeGitHub({
      [TOKEN_ROUTE]: tokenOk,
      "GET /repos/zelvior/audityxe/git/ref/heads/main": () => ({ status: 200, json: { object: { sha: SHA } } }),
      "POST /repos/zelvior/audityxe/git/refs": () => ({ status: 422, json: { message: "Reference already exists" } }),
    });
    await assert.rejects(
      openAutoFixPr(cfg, { ...base, files: [{ path: "a.txt", content: "x" }] }, failing.fetchFn, NOW),
      (e: unknown) => e instanceof GitHubError && e.status === 422 && /already exists/.test(e.message)
    );
    console.log("ok  auto-PR rejects traversal, bad names, and oversize input before any call");
  }

  // ---------- commit status (preview checks) ----------
  {
    const gh = fakeGitHub({
      [TOKEN_ROUTE]: tokenOk,
      "POST /repos/zelvior/audityxe/statuses/": () => ({ status: 201, json: { id: 7 } }),
    });
    const r = await postCommitStatus(cfg, {
      owner: "zelvior", repo: "audityxe", installationId: "99", sha: SHA, state: "success",
      context: "audityxe/preview", description: "x".repeat(300), targetUrl: "https://audityxe.xyz/audit",
    }, gh.fetchFn, NOW);
    assert.equal(r.id, 7);
    const body = gh.calls[1].body;
    assert.equal(body.state, "success");
    assert.equal(body.description.length, 140, "description is capped at 140 chars");
    assert.equal(body.target_url, "https://audityxe.xyz/audit");
    await assert.rejects(postCommitStatus(cfg, { owner: "zelvior", repo: "audityxe", installationId: "99", sha: "short", state: "success", context: "c", description: "d" }, gh.fetchFn, NOW), /40-character/);
    await assert.rejects(postCommitStatus(cfg, { owner: "zelvior", repo: "audityxe", installationId: "99", sha: SHA, state: "bogus" as any, context: "c", description: "d" }, gh.fetchFn, NOW), /state/);
    await assert.rejects(postCommitStatus(cfg, { owner: "zelvior", repo: "audityxe", installationId: "99", sha: SHA, state: "success", context: "c", description: "d", targetUrl: "http://insecure" }, gh.fetchFn, NOW), /https/);
    assert.deepEqual(previewStatusFor(7.5, 7), { state: "success", description: "Audityxe score 7.5/10 (minimum 7)" });
    assert.equal(previewStatusFor(6.9, 7).state, "failure");
    assert.equal(previewStatusFor(7, 7).state, "success", "threshold is inclusive");
    console.log("ok  preview commit statuses and thresholds");
  }

  // ---------- agent readiness ----------
  {
    const robots = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n";
    const access = aiCrawlerAccess(robots);
    assert.equal(access.GPTBot, "blocked");
    assert.equal(access.ClaudeBot, "allowed", "wildcard group allows bots not named");
    assert.equal(aiCrawlerAccess(null).CCBot, "unspecified");
    assert.equal(aiCrawlerAccess("User-agent: ClaudeBot\nDisallow: /\nAllow: /\n").ClaudeBot, "allowed", "explicit Allow / cancels blocking");
    assert.equal(aiCrawlerAccess("# GPTBot\nuser-agent: gptbot # comment\nDisallow: /private\n").GPTBot, "allowed", "partial disallow is not a block");

    const full = scoreAgentReadiness({ robotsTxt: "User-agent: *\nAllow: /", llmsTxt: true, sitemap: true, jsonLdBlocks: 3, openApiSpec: true, mcpEndpoint: true, textAlternative: true });
    assert.equal(full.score, 100);
    assert.equal(full.level, "agent-ready");
    const none = scoreAgentReadiness({ robotsTxt: null, llmsTxt: false, sitemap: false, jsonLdBlocks: 0, openApiSpec: false, mcpEndpoint: false, textAlternative: false });
    assert.equal(none.checks[0].points, 20, "no robots.txt means no crawler is blocked, so the check earns full points");
    assert.equal(none.score, 20);
    assert.equal(none.level, "not-ready");
    const blockedAll = scoreAgentReadiness({ robotsTxt: "User-agent: *\nDisallow: /", llmsTxt: false, sitemap: false, jsonLdBlocks: 0, openApiSpec: false, mcpEndpoint: false, textAlternative: false });
    assert.equal(blockedAll.checks[0].points, 0, "every AI crawler blocked earns 0");
    const partialJsonLd = scoreAgentReadiness({ ...full, jsonLdBlocks: 1, robotsTxt: null } as any);
    assert.equal(partialJsonLd.checks.find((c) => c.id === "structured-data")!.points, 8);
    console.log("ok  agent readiness: robots parsing and weighted score");
  }

  // ---------- compliance mapping ----------
  {
    const out = mapFindingsToCompliance([
      { label: "Images without alt text", status: "fail" },
      { label: "Missing HSTS header", status: "warn" },
      { label: "HTTPS enforced", status: "pass" },
      { label: "Cookie banner present", status: "pass" },
    ]);
    const get = (c: string) => out.find((r) => r.control === c)!;
    assert.equal(get("1.1.1").status, "fail");
    assert.equal(get("14.4.5").status, "fail");
    assert.equal(get("9.1.1").status, "pass");
    assert.equal(get("Art. 7").status, "pass");
    assert.equal(get("3.1.1").status, "not-assessed", "no finding means not assessed, not pass");
    assert.deepEqual(get("1.1.1").matchedFindings, ["Images without alt text"]);
    console.log("ok  compliance mapping: fail/pass/not-assessed");
  }

  // ---------- score history ----------
  {
    const h = buildHistory([
      { at: "2026-03-02T10:00:00Z", score: 6 },
      { at: "2026-03-01T08:00:00Z", score: 5 },
      { at: "2026-03-02T18:00:00Z", score: 6.8 },
      { at: "not a date", score: 9 },
      { at: "2026-03-03T09:00:00Z", score: Number.NaN },
    ]);
    assert.equal(h.points.length, 2, "one point per day, invalid rows dropped");
    assert.equal(h.first, 5);
    assert.equal(h.latest, 6.8, "last audit of the day wins");
    assert.equal(h.trend, "up");
    assert.equal(buildHistory([]).trend, "none");
    assert.equal(buildHistory([{ at: "2026-01-01T00:00:00Z", score: 3 }, { at: "2026-01-02T00:00:00Z", score: 3.01 }]).trend, "flat");
    const d = sparklinePath([0, 5, 10], 100, 50, 0, 10);
    assert.equal(d, "M0.00,50.00 L50.00,25.00 L100.00,0.00");
    assert.equal(sparklinePath([99], 100, 50, 0, 10), "M50.00,0.00", "values clamp to the range");
    assert.equal(sparklinePath([], 100, 50), "");
    console.log("ok  score history and sparkline");
  }

  // ---------- badges ----------
  {
    const secret = "s".repeat(40);
    const token = signBadge({ host: "audityxe.xyz", score: 8.4, issuedAt: NOW * 1000 }, secret);
    const good = verifyBadge(token, secret, NOW * 1000 + 1000);
    assert.ok(good.ok && good.payload.score === 8.4 && good.payload.host === "audityxe.xyz");

    const [body] = token.split(".");
    const tampered = Buffer.from(JSON.stringify({ host: "audityxe.xyz", score: 10, issuedAt: NOW * 1000 })).toString("base64url");
    assert.deepEqual(verifyBadge(`${tampered}.${token.split(".")[1]}`, secret, NOW * 1000), { ok: false, reason: "bad-signature" }, "edited payload fails");
    assert.deepEqual(verifyBadge(token, "x".repeat(40), NOW * 1000), { ok: false, reason: "bad-signature" }, "wrong secret fails");
    assert.deepEqual(verifyBadge(token, secret, NOW * 1000 + BADGE_MAX_AGE_MS + 1), { ok: false, reason: "expired" });
    assert.deepEqual(verifyBadge("nodots", secret), { ok: false, reason: "malformed" });
    assert.ok(body.length > 10);
    assert.throws(() => signBadge({ host: "localhost", score: 5, issuedAt: NOW }, secret), /Invalid host/);
    assert.throws(() => signBadge({ host: "audityxe.xyz", score: 11, issuedAt: NOW }, secret), /0–10/);
    assert.throws(() => signBadge({ host: "audityxe.xyz", score: 5, issuedAt: NOW }, "short"), /32 characters/);
    console.log("ok  verifiable badges: signature, tamper, expiry");
  }

  // ---------- competitors ----------
  {
    const snaps = [
      { host: "audityxe.xyz", score: 7, at: "2026-03-01T00:00:00Z" },
      { host: "audityxe.xyz", score: 8, at: "2026-03-05T00:00:00Z" },
      { host: "rival.example", score: 9, at: "2026-03-05T00:00:00Z" },
      { host: "other.example", score: 6, at: "2026-03-05T00:00:00Z" },
      { host: "tie.example", score: 8, at: "2026-03-04T00:00:00Z" },
    ];
    const ranks = rankHosts(snaps);
    assert.equal(ranks[0].host, "rival.example");
    assert.equal(ranks.find((r) => r.host === "audityxe.xyz")!.rank, 2);
    assert.equal(ranks.find((r) => r.host === "tie.example")!.rank, 2, "ties share a rank");
    const cmp = compareToCompetitors("audityxe.xyz", snaps)!;
    assert.deepEqual(cmp.aheadOf, ["other.example"]);
    assert.deepEqual(cmp.behind, ["rival.example"]);
    assert.equal(cmp.gapToBest, 1);
    assert.equal(compareToCompetitors("unknown.example", snaps), null);

    const drops = regressions(
      [{ host: "a.example", score: 8, at: "2026-03-01T00:00:00Z" }, { host: "b.example", score: 7, at: "2026-03-01T00:00:00Z" }],
      [{ host: "a.example", score: 6.8, at: "2026-03-08T00:00:00Z" }, { host: "b.example", score: 7.2, at: "2026-03-08T00:00:00Z" }, { host: "c.example", score: 1, at: "2026-03-08T00:00:00Z" }],
      0.5
    );
    assert.deepEqual(drops, [{ host: "a.example", from: 8, to: 6.8, drop: 1.2 }], "only real drops past the threshold; new hosts ignored");
    console.log("ok  competitor ranking, gaps, and regressions");
  }

  console.log("\nAll advanced feature tests passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
