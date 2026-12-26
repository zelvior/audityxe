import { CAPTCHA_ALPHABET, CAPTCHA_LENGTH } from "./captcha-alphabet";

// Client-side helpers for the auto-PR panel. Pure, so they can be tested. These checks only
// make the form friendlier. The server in app/api/github/auto-pr re-checks everything, and
// the server is the authority.

export const AUTO_PR_MAX_FILES = 20;
export const AUTO_PR_MAX_FILE_CHARS = 200_000;
export const AUTO_PR_MAX_TITLE = 256;

export interface AutoPrFileDraft {
  path: string;
  content: string;
}

export interface AutoPrDraft {
  owner: string;
  repo: string;
  baseBranch: string;
  title: string;
  body: string;
  files: AutoPrFileDraft[];
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;
const PATH_RE = /^[A-Za-z0-9._/-]{1,300}$/;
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

/** Returns human-readable problems. An empty array means the draft can be submitted. */
export function validateDraft(d: AutoPrDraft, captchaAnswer: string): string[] {
  const errors: string[] = [];
  if (!parseRepoInput(`${d.owner}/${d.repo}`)) errors.push("Enter a valid repository, e.g. owner/repo.");
  if (!BRANCH_RE.test(d.baseBranch) || d.baseBranch.includes("..")) errors.push("The base branch name is not valid.");
  if (!d.title.trim()) errors.push("Add a PR title.");
  if (d.title.length > AUTO_PR_MAX_TITLE) errors.push(`The title must be ${AUTO_PR_MAX_TITLE} characters or fewer.`);
  if (d.body.length > 65_536) errors.push("The PR description is too long.");
  if (d.files.length === 0) errors.push("Add at least one file.");
  if (d.files.length > AUTO_PR_MAX_FILES) errors.push(`A PR can change at most ${AUTO_PR_MAX_FILES} files.`);
  d.files.forEach((f, i) => {
    const n = i + 1;
    if (!PATH_RE.test(f.path) || f.path.startsWith("/") || f.path.includes("..") || f.path.includes("//")) {
      errors.push(`File ${n}: the path is not valid (use letters, digits, . _ - and /).`);
    }
    if (!f.content.trim()) errors.push(`File ${n}: the content is empty.`);
    if (f.content.length > AUTO_PR_MAX_FILE_CHARS) errors.push(`File ${n}: the content is too large.`);
  });
  if (!CAPTCHA_RE.test(captchaAnswer.toUpperCase().replace(/[\s-]/g, ""))) errors.push("Type the 6 characters shown in the captcha.");
  return errors;
}

/** Data URL for an SVG captcha. Rendering through <img> keeps the SVG from running any script. */
export function captchaImageSrc(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Default PR description built from the audit's own findings. Plain text only. */
export function defaultPrBody(host: string, problems: string[]): string {
  const list = problems.slice(0, 15).map((p) => `- ${p}`).join("\n");
  return [
    `Automated fix suggestions from Audityxe for ${host}.`,
    "",
    list || "- See the audit report for details.",
    "",
    "Review every change before merging. The bot does not merge.",
  ].join("\n");
}
