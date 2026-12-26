import { CAPTCHA_ALPHABET, CAPTCHA_LENGTH } from "./captcha-alphabet";

// Client-side helpers for the auto-PR panel. Pure, so they can be tested. These checks only
// make the form friendlier. The server in app/api/github/auto-pr re-checks everything, and
// the server is the authority.

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;
const CAPTCHA_RE = new RegExp(`^[${CAPTCHA_ALPHABET}]{${CAPTCHA_LENGTH}}$`);

/** Accepts "owner/repo" or a github.com URL, returns the parts or null. */
export function parseRepoInput(raw: string): { owner: string; repo: string } | null {
  let v = raw.trim();
  v = v.replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = v.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === "." || repo === "..") return null;
  return { owner, repo };
}

/** Returns human-readable problems. An empty array means the request can be submitted. */
export function validateAutoFixForm(repoInput: string, baseBranch: string, captchaAnswer: string): string[] {
  const errors: string[] = [];
  if (!parseRepoInput(repoInput)) errors.push("Enter a valid repository, e.g. owner/repo.");
  if (!BRANCH_RE.test(baseBranch) || baseBranch.includes("..")) errors.push("The base branch name is not valid.");
  if (!CAPTCHA_RE.test(captchaAnswer.toUpperCase().replace(/[\s-]/g, ""))) errors.push("Type the characters shown in the captcha.");
  return errors;
}

/** Data URL for an SVG captcha. Rendering through <img> keeps the SVG from running any script. */
export function captchaImageSrc(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Finds a proof-of-work solution: a short string s where sha256(`${nonce}:${s}`) starts with
 * `bits` zero bits. It yields to the event loop regularly so the page stays responsive.
 * Mirrors powValid in lib/captcha.ts.
 */
export async function solvePow(nonce: string, bits: number, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<string> {
  const enc = new TextEncoder();
  for (let i = 0; ; i++) {
    const candidate = i.toString(36);
    const digest = new Uint8Array(await subtle.digest("SHA-256", enc.encode(`${nonce}:${candidate}`)));
    if (leadingZeroBits(digest) >= bits) return candidate;
    if (i % 500 === 499) await new Promise((r) => setTimeout(r, 0));
  }
}

export function leadingZeroBits(bytes: Uint8Array): number {
  let n = 0;
  for (const b of bytes) {
    if (b === 0) {
      n += 8;
      continue;
    }
    return n + Math.clz32(b) - 24;
  }
  return n;
}
