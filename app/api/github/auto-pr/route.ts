import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { clientIp, ipSubject } from "@/lib/abuse/core";
import { memBurst } from "@/lib/abuse/store";
import { consumeWindows } from "@/lib/rate-windows";
import { verifyCaptcha, CaptchaUnavailableError } from "@/lib/captcha-store";
import {
  AUTO_PR_LIMITS,
  headBranchFor,
  parseAllowedRepos,
  parseAutoFixRequest,
  parseInstallationId,
  repoAllowed,
} from "@/lib/auto-pr-policy";
import { verifyAutoFixToken } from "@/lib/auto-fix-token";
import { GitHubError, githubAppConfigFromEnv, openAutoFixPr } from "@/lib/github-app";
import { randomBytes } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const NO_STORE = { "cache-control": "no-store" };

function fail(status: number, error: string, code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return NextResponse.json({ error, code, ...extra }, { status, headers: { ...NO_STORE, ...headers } });
}

/**
 * POST /api/github/auto-pr
 * Opens a fix PR from the audityxe-bot GitHub App on an allowlisted repo. The files and PR
 * text come from a fix plan that the server signed when it ran the audit, bound to this user
 * and expiring after two hours. Every request is gated by, in order: a per-IP burst guard,
 * per-IP windows, a signed-in account with a verified email, per-account windows, the signed
 * plan check, a repo allowlist, and a single-use captcha. Each attempt
 * counts against the limits, including wrong captcha answers. Fails closed if any of
 * CAPTCHA_SECRET, GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, AUTO_PR_ALLOWED_REPOS, or
 * AUTO_PR_INSTALLATION_ID is missing.
 */
export async function POST(req: NextRequest) {
  const cfg = (() => {
    try {
      return githubAppConfigFromEnv();
    } catch {
      return null;
    }
  })();
  const allowed = parseAllowedRepos(process.env.AUTO_PR_ALLOWED_REPOS);
  const installationId = parseInstallationId(process.env.AUTO_PR_INSTALLATION_ID);
  const captchaReady = (process.env.CAPTCHA_SECRET || "").length >= 32;
  if (!cfg || allowed.size === 0 || !installationId || !captchaReady) {
    return fail(503, "Auto-PR is not configured.", "UNCONFIGURED");
  }

  const ip = ipSubject(clientIp(req));
  if (!memBurst(`autopr-burst:${ip}`, 5, 60_000)) {
    return fail(429, "Too many requests. Slow down.", "RATE_LIMITED", {}, { "Retry-After": "60" });
  }

  let identity;
  try {
    const ipLimit = await consumeWindows("autopr-ip", ip, AUTO_PR_LIMITS.ip);
    if (!ipLimit.allowed) {
      return fail(429, "Too many auto-PR requests from this network. Try again later.", "RATE_LIMITED", {}, { "Retry-After": String(ipLimit.retryAfterSec) });
    }
    identity = await requireAuth(req, { requireEmailVerified: true });
    const acct = await consumeWindows("autopr-uid", identity.uid, AUTO_PR_LIMITS.account);
    if (!acct.allowed) {
      return fail(429, "You have reached the auto-PR limit for your account. Try again later.", "RATE_LIMITED", {}, { "Retry-After": String(acct.retryAfterSec) });
    }
  } catch (err) {
    if (err instanceof AuthError) return fail(err.status, err.message, err.code || "UNAUTHORIZED");
    console.error("[auto-pr] limit check failed:", err instanceof Error ? err.message : err);
    return fail(503, "Auto-PR is temporarily unavailable.", "UNAVAILABLE");
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail(400, "Request body must be JSON.", "BAD_REQUEST");
  }
  const parsed = parseAutoFixRequest(json);
  if (!parsed.ok) return fail(400, parsed.error, "BAD_REQUEST");
  const input = parsed.value;

  if (!repoAllowed(allowed, input.owner, input.repo)) {
    return fail(403, "This repository is not enabled for auto-PR.", "REPO_NOT_ALLOWED");
  }

  // The plan must carry this account's signature and be unexpired. A forged or edited plan fails here.
  const plan = verifyAutoFixToken(input.autoFixToken, identity.uid, process.env.CAPTCHA_SECRET || "", Date.now());
  if (!plan) {
    return fail(400, "That audit has expired or is not yours. Run the audit again, then open the fix PR.", "AUTO_FIX_INVALID");
  }

  let verdict;
  try {
    verdict = await verifyCaptcha(input.captchaId, input.captchaAnswer, Date.now(), input.captchaPow);
  } catch (err) {
    if (err instanceof CaptchaUnavailableError) return fail(503, "Auto-PR is not configured.", "UNCONFIGURED");
    console.error("[auto-pr] captcha check failed:", err instanceof Error ? err.message : err);
    return fail(503, "Auto-PR is temporarily unavailable.", "UNAVAILABLE");
  }
  if (!verdict.ok) {
    const attemptsLeft = verdict.reason === "wrong" ? verdict.attemptsLeft : 0;
    const message =
      verdict.reason === "wrong"
        ? `That captcha answer is wrong. ${attemptsLeft} attempt(s) left on this challenge.`
        : "That captcha is no longer valid. Request a new one.";
    return fail(403, message, "CAPTCHA_FAILED", { attemptsLeft });
  }

  try {
    const pr = await openAutoFixPr(cfg, {
      owner: input.owner,
      repo: input.repo,
      installationId,
      baseBranch: input.baseBranch,
      headBranch: headBranchFor(new Date(), randomBytes(6).toString("hex")),
      title: plan.title,
      body: plan.body,
      files: plan.files,
    });
    return NextResponse.json({ number: pr.number, url: pr.url, branch: pr.branch }, { status: 201, headers: NO_STORE });
  } catch (err) {
    // Log the server-side detail only. Never echo GitHub's error text or the key to the client.
    console.error("[auto-pr] PR creation failed:", err instanceof GitHubError ? `github ${err.status}` : "error");
    return fail(502, "GitHub rejected the auto-PR request. Check the repo and App installation.", "GITHUB_ERROR");
  }
}
