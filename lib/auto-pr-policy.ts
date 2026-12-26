// Policy for the captcha-gated auto-PR route. Pure: no I/O, so it can be tested directly.
//
// Who can open a PR is decided by three server-side controls, none of which the client sets:
//   1. the repo must be on AUTO_PR_ALLOWED_REPOS (owner/repo, comma separated);
//   2. the App installation comes from AUTO_PR_INSTALLATION_ID, not from the request;
//   3. every request must pass a captcha and the per-IP and per-account limits below.
// If any of these is missing, the route fails closed.

import { assertRepo } from "./github-app";

/** [limit, windowSec] pairs. Every attempt counts, including failed captchas. */
export const AUTO_PR_LIMITS = {
  ip: [
    [3, 60 * 60],
    [10, 24 * 60 * 60],
  ] as [number, number][],
  account: [
    [2, 60 * 60],
    [5, 24 * 60 * 60],
  ] as [number, number][],
};

export const CAPTCHA_ISSUE_LIMITS = {
  ip: [
    [20, 10 * 60],
    [200, 24 * 60 * 60],
  ] as [number, number][],
};

export const READINESS_LIMITS = {
  ip: [
    [20, 10 * 60],
    [200, 24 * 60 * 60],
  ] as [number, number][],
};

export function parseAllowedRepos(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const item of (raw ?? "").split(",")) {
    const v = item.trim().toLowerCase();
    if (!v) continue;
    const [owner, repo, ...rest] = v.split("/");
    if (!owner || !repo || rest.length) continue;
    try {
      assertRepo(owner, repo);
    } catch {
      continue;
    }
    out.add(`${owner}/${repo}`);
  }
  return out;
}

export function parseInstallationId(raw: string | undefined): string | null {
  const v = (raw ?? "").trim();
  return /^\d{1,12}$/.test(v) ? v : null;
}

export interface AutoFixRequest {
  captchaId: string;
  captchaAnswer: string;
  owner: string;
  repo: string;
  baseBranch: string;
  /** Reference to a finished audit job. The server reads the audit result itself. */
  auditJobId: string;
  auditToken: string;
  /** Proof-of-work solution for the captcha challenge. Null when not supplied. */
  captchaPow: string | null;
}

export type ParseResult = { ok: true; value: AutoFixRequest } | { ok: false; error: string };

const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,120}$/;
const JOB_ID_RE = /^[A-Za-z0-9]{10,64}$/;
const JOB_TOKEN_RE = /^[a-f0-9]{48}$/;

/**
 * Validates the untrusted request body. Never throws. The body carries no file contents or
 * PR text: the server builds both from the audit it looks up by reference.
 */
export function parseAutoFixRequest(input: unknown): ParseResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Request body must be a JSON object." };
  const b = input as Record<string, unknown>;

  const str = (k: string, max: number): string | null => {
    const v = b[k];
    return typeof v === "string" && v.length > 0 && v.length <= max ? v : null;
  };

  const owner = str("owner", 100);
  const repo = str("repo", 100);
  if (!owner || !repo) return { ok: false, error: "owner and repo are required." };
  try {
    assertRepo(owner, repo);
  } catch {
    return { ok: false, error: "Invalid owner or repo name." };
  }

  const captchaId = str("captchaId", 128);
  const captchaAnswer = str("captchaAnswer", 32);
  if (!captchaId || !captchaAnswer) return { ok: false, error: "A captcha is required." };

  const baseBranch = typeof b.baseBranch === "string" && b.baseBranch ? b.baseBranch : "main";
  if (!BRANCH_RE.test(baseBranch) || baseBranch.includes("..")) return { ok: false, error: "Invalid base branch." };

  const auditJobId = str("auditJobId", 64);
  const auditToken = str("auditToken", 64);
  if (!auditJobId || !JOB_ID_RE.test(auditJobId) || !auditToken || !JOB_TOKEN_RE.test(auditToken)) {
    return { ok: false, error: "Run an audit first, then open the fix PR from its results." };
  }

  return {
    ok: true,
    value: { captchaId, captchaAnswer, owner, repo, baseBranch, auditJobId, auditToken, captchaPow: str("captchaPow", 64) },
  };
}

/** Unique head branch per request, under a fixed prefix the bot owns. */
export function headBranchFor(now: Date, random: string): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const suffix = random.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase() || "x";
  return `audityxe/auto-fix-${stamp}-${suffix}`;
}

export function repoAllowed(allowed: Set<string>, owner: string, repo: string): boolean {
  return allowed.has(`${owner}/${repo}`.toLowerCase());
}
