// GitHub App client: auto-PRs and preview commit statuses.
//
// Auth flow: sign a short-lived JWT (RS256) with the App's private key, exchange it for an
// installation access token scoped to one installation, then call the REST API with that token.
// The private key comes from the environment (GITHUB_APP_PRIVATE_KEY). It is never logged,
// returned, or written to the repository. Without it, every entry point returns "disabled".

import { createSign } from "node:crypto";

export const GITHUB_API = "https://api.github.com";
export const MAX_FILES_PER_PR = 20;
export const MAX_FILE_CHARS = 200_000;

export interface GitHubAppConfig {
  appId: string;
  privateKey: string;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class GitHubError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "GitHubError";
  }
}

/** Reads the App config from the environment. Returns null when not configured (feature off). */
export function githubAppConfigFromEnv(env: Record<string, string | undefined> = process.env): GitHubAppConfig | null {
  const appId = env.GITHUB_APP_ID?.trim();
  const raw = env.GITHUB_APP_PRIVATE_KEY?.trim();
  if (!appId || !raw) return null;
  if (!/^\d{1,12}$/.test(appId)) throw new Error("GITHUB_APP_ID must be numeric.");
  // Env dashboards often store the PEM with literal \n sequences.
  const privateKey = raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
  return { appId, privateKey };
}

/** RS256 JWT for the App. GitHub requires exp - iat <= 600 s; we use iat-60 (clock skew) and +9 min. */
export function createAppJwt(appId: string, privateKey: string, nowSec: number = Math.floor(Date.now() / 1000)): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const header = b64({ alg: "RS256", typ: "JWT" });
  const payload = b64({ iat: nowSec - 60, exp: nowSec + 540, iss: appId });
  const signature = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKey).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

async function gh(fetchFn: FetchFn, token: string, method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetchFn(`${GITHUB_API}${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new GitHubError(`GitHub ${method} ${path} failed with ${res.status}${data?.message ? `: ${data.message}` : ""}`, res.status);
  }
  return data;
}

export async function getInstallationToken(
  cfg: GitHubAppConfig,
  installationId: string,
  fetchFn: FetchFn = fetch,
  nowSec?: number
): Promise<string> {
  assertNumeric(installationId, "installationId");
  const jwt = createAppJwt(cfg.appId, cfg.privateKey, nowSec);
  const data = await gh(fetchFn, jwt, "POST", `/app/installations/${installationId}/access_tokens`);
  if (!data?.token) throw new GitHubError("GitHub returned no installation token.", 502);
  return data.token as string;
}

// ---------- validation (run before any network call) ----------

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const CONTEXT_RE = /^[A-Za-z0-9 ._/-]{1,100}$/;

function assertNumeric(value: string, name: string) {
  if (!/^\d{1,12}$/.test(value)) throw new Error(`${name} must be numeric.`);
}

export function assertRepo(owner: string, repo: string) {
  if (!OWNER_RE.test(owner)) throw new Error("Invalid repository owner.");
  if (!REPO_RE.test(repo) || repo === "." || repo === "..") throw new Error("Invalid repository name.");
}

export function assertBranch(branch: string) {
  if (!BRANCH_RE.test(branch) || branch.includes("..") || branch.startsWith("/") || branch.endsWith("/") || branch.includes("//")) {
    throw new Error(`Invalid branch name: ${branch}`);
  }
}

export function assertFilePath(path: string) {
  if (!/^[A-Za-z0-9._/-]{1,300}$/.test(path) || path.startsWith("/") || path.includes("..") || path.includes("//")) {
    throw new Error(`Invalid file path: ${path}`);
  }
}

// ---------- auto-PR ----------

export interface AutoFixFile {
  path: string;
  content: string;
}

export interface AutoFixPrInput {
  owner: string;
  repo: string;
  installationId: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
  files: AutoFixFile[];
}

async function existingFileSha(fetchFn: FetchFn, token: string, owner: string, repo: string, path: string, ref: string): Promise<string | null> {
  try {
    const data = await gh(fetchFn, token, "GET", `/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`);
    return typeof data?.sha === "string" ? data.sha : null;
  } catch (err) {
    if (err instanceof GitHubError && err.status === 404) return null;
    throw err;
  }
}

/**
 * Opens a pull request that changes the given files. It creates a new branch from the base,
 * commits each file to it, then opens the PR. Returns the PR number and URL.
 */
export async function openAutoFixPr(
  cfg: GitHubAppConfig,
  input: AutoFixPrInput,
  fetchFn: FetchFn = fetch,
  nowSec?: number
): Promise<{ number: number; url: string; branch: string }> {
  assertRepo(input.owner, input.repo);
  assertBranch(input.baseBranch);
  assertBranch(input.headBranch);
  assertNumeric(input.installationId, "installationId");
  if (!input.title.trim() || input.title.length > 256) throw new Error("PR title must be 1–256 characters.");
  if (input.body.length > 65_536) throw new Error("PR body is too long.");
  if (input.files.length === 0 || input.files.length > MAX_FILES_PER_PR) {
    throw new Error(`A PR must change 1–${MAX_FILES_PER_PR} files.`);
  }
  for (const f of input.files) {
    assertFilePath(f.path);
    if (f.content.length > MAX_FILE_CHARS) throw new Error(`File too large: ${f.path}`);
  }

  const token = await getInstallationToken(cfg, input.installationId, fetchFn, nowSec);
  const { owner, repo } = input;
  const base = await gh(fetchFn, token, "GET", `/repos/${owner}/${repo}/git/ref/heads/${input.baseBranch}`);
  const sha: string = base?.object?.sha;
  if (!sha || !SHA_RE.test(sha)) throw new GitHubError("Could not read the base branch.", 502);

  await gh(fetchFn, token, "POST", `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${input.headBranch}`, sha });

  for (const f of input.files) {
    const fileSha = await existingFileSha(fetchFn, token, owner, repo, f.path, input.baseBranch);
    await gh(fetchFn, token, "PUT", `/repos/${owner}/${repo}/contents/${f.path}`, {
      message: input.title,
      content: Buffer.from(f.content, "utf8").toString("base64"),
      branch: input.headBranch,
      ...(fileSha ? { sha: fileSha } : {}),
    });
  }

  const pr = await gh(fetchFn, token, "POST", `/repos/${owner}/${repo}/pulls`, {
    title: input.title,
    body: input.body,
    head: input.headBranch,
    base: input.baseBranch,
  });
  return { number: pr.number, url: pr.html_url, branch: input.headBranch };
}

// ---------- preview checks (commit statuses) ----------

export type CommitState = "error" | "failure" | "pending" | "success";

export interface CommitStatusInput {
  owner: string;
  repo: string;
  installationId: string;
  sha: string;
  state: CommitState;
  context: string;
  description: string;
  targetUrl?: string;
}

export async function postCommitStatus(
  cfg: GitHubAppConfig,
  input: CommitStatusInput,
  fetchFn: FetchFn = fetch,
  nowSec?: number
): Promise<{ id: number | null }> {
  assertRepo(input.owner, input.repo);
  assertNumeric(input.installationId, "installationId");
  if (!SHA_RE.test(input.sha)) throw new Error("sha must be a full 40-character commit id.");
  if (!["error", "failure", "pending", "success"].includes(input.state)) throw new Error("Invalid commit state.");
  if (!CONTEXT_RE.test(input.context)) throw new Error("Invalid status context.");
  if (input.targetUrl !== undefined && !/^https:\/\//.test(input.targetUrl)) throw new Error("target_url must be https.");

  const token = await getInstallationToken(cfg, input.installationId, fetchFn, nowSec);
  const data = await gh(fetchFn, token, "POST", `/repos/${input.owner}/${input.repo}/statuses/${input.sha}`, {
    state: input.state,
    context: input.context,
    description: input.description.slice(0, 140),
    ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
  });
  return { id: typeof data?.id === "number" ? data.id : null };
}

/** Maps an audit score to a commit state. The threshold is inclusive. */
export function previewStatusFor(score: number, threshold: number, max = 10): { state: CommitState; description: string } {
  const ok = score >= threshold;
  return {
    state: ok ? "success" : "failure",
    description: `Audityxe score ${score}/${max} (minimum ${threshold})`,
  };
}
