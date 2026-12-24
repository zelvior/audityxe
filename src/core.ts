import type { AuditResult, FixItem } from "audityxe-cli/dist/src/engine/types";
import { buildAiFixPrompt } from "audityxe-cli/dist/src/engine/ai-fix-prompt";

export type CrawlMode = "fast" | "deep" | "max" | "ultra";

export interface AuditRunOptions {
  crawlMode: CrawlMode;
}

/** The engine call, injected so tests can run without the network. */
export type AuditRunner = (
  url: string,
  competitorUrl: string | undefined,
  options: AuditRunOptions
) => Promise<AuditResult>;

export const MAX_URL_LENGTH = 2048;
export const DEFAULT_TTL_MS = 10 * 60 * 1000;
export const TOP_FIXES = 10;

export class InputError extends Error {}

export function validateUrlInput(raw: unknown, field = "url"): string {
  if (typeof raw !== "string" || !raw.trim()) throw new InputError(`${field} is required.`);
  const trimmed = raw.trim();
  if (trimmed.length > MAX_URL_LENGTH) throw new InputError(`${field} is too long.`);
  return trimmed;
}

export interface AuditSummary {
  url: string;
  overall: number;
  scale: "0-10";
  verdict: string;
  crawlMode: CrawlMode;
  securityGrade: string | null;
  categories: { key: string; label: string; score: number }[];
  findingCount: number;
  topFixes: Pick<FixItem, "id" | "category" | "target" | "problem" | "evidence" | "fix">[];
  competitor: { url: string; overall: number } | null;
  note: string;
}

export function summarizeAudit(result: AuditResult): AuditSummary {
  const fixes = Array.isArray(result.fixes) ? result.fixes : [];
  return {
    url: result.url,
    overall: result.overall,
    scale: "0-10",
    verdict: result.verdict,
    crawlMode: result.crawlMode,
    securityGrade: result.securityGrade ?? null,
    categories: result.categories.map((c) => ({ key: c.key, label: c.label, score: c.score })),
    findingCount: fixes.length,
    topFixes: fixes.slice(0, TOP_FIXES).map((f) => ({
      id: f.id,
      category: f.category,
      target: f.target,
      problem: f.problem,
      evidence: f.evidence,
      fix: f.fix,
    })),
    competitor: (result as AuditResult & { competitor?: { url: string; overall: number } | null })
      .competitor ?? null,
    note:
      fixes.length > TOP_FIXES
        ? `Showing the top ${TOP_FIXES} of ${fixes.length} findings. Call get_fix_prompt for the full list.`
        : "All findings are included.",
  };
}

interface CacheEntry {
  result: AuditResult;
  expiresAt: number;
}

export interface AuditService {
  audit(url: string, opts?: { competitorUrl?: string; crawlMode?: CrawlMode }): Promise<AuditResult>;
  fixPrompt(url: string, opts?: { crawlMode?: CrawlMode; maxIssues?: number }): Promise<string>;
}

/**
 * Wraps the audit engine with input validation and a short in-process cache,
 * so an agent that calls audit_website and then get_fix_prompt for the same
 * site does not run the audit twice.
 */
export function createAuditService(opts: {
  runner: AuditRunner;
  ttlMs?: number;
  now?: () => number;
}): AuditService {
  const runner = opts.runner;
  const ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
  const now = opts.now ?? (() => Date.now());
  const cache = new Map<string, CacheEntry>();

  async function run(url: string, competitorUrl: string | undefined, crawlMode: CrawlMode): Promise<AuditResult> {
    const key = `${crawlMode}|${url}|${competitorUrl ?? ""}`;
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now()) return hit.result;
    cache.delete(key);
    const result = await runner(url, competitorUrl, { crawlMode });
    cache.set(key, { result, expiresAt: now() + ttlMs });
    return result;
  }

  function resolveMode(mode: CrawlMode | undefined): CrawlMode {
    return mode ?? "fast";
  }

  return {
    async audit(url, o = {}) {
      const target = validateUrlInput(url);
      const competitor = o.competitorUrl !== undefined ? validateUrlInput(o.competitorUrl, "competitor_url") : undefined;
      return run(target, competitor, resolveMode(o.crawlMode));
    },
    async fixPrompt(url, o = {}) {
      const target = validateUrlInput(url);
      const result = await run(target, undefined, resolveMode(o.crawlMode));
      return buildAiFixPrompt(result, { maxIssues: o.maxIssues });
    },
  };
}

export function asTextResult(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], isError };
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
