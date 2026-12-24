/**
 * Audit mode configuration — single source of truth for the four crawl
 * depths. Every module, check, timeout, UI control, and export reads its
 * behavior from here so the modes can never drift apart.
 */
export type AuditMode = "fast" | "deep" | "max" | "ultra";
export interface AuditModeConfig {
    id: AuditMode;
    label: string;
    description: string;
    /** Max pages to crawl (including homepage). */
    maxPages: number;
    /** Max crawl depth in hops from homepage. */
    maxDepth: number;
    /** Max concurrent fetches. */
    maxConcurrentFetches: number;
    /** Per-request timeout in ms. */
    requestTimeoutMs: number;
    /** Max links sampled per page. */
    maxLinksPerPage: number;
    /** Internal crawl budget in ms. */
    crawlBudgetMs: number;
    /** Whether to use cheerio (DOM) parsing (true across all modes for accuracy). */
    useCheerio: boolean;
    /** Whether to fetch and enforce robots.txt. */
    respectRobots: boolean;
    /** Number of retries per failed request. */
    retries: number;
    /** Whether to seed from sitemap.xml. */
    sitemapSeeding: boolean;
    /** Overall audit timeout in ms (no competitor, no PSI). */
    overallTimeoutMs: number;
    /** Overall audit timeout with competitor. */
    competitorTimeoutMs: number;
    /** Overall audit timeout with PSI. */
    psiTimeoutMs: number;
    /** Overall audit timeout with competitor + PSI. */
    competitorPsiTimeoutMs: number;
}
export declare const AUDIT_MODES: Record<AuditMode, AuditModeConfig>;
/** Ordered list for UI rendering. */
export declare const AUDIT_MODE_ORDER: AuditMode[];
/** Default mode. */
export declare const DEFAULT_AUDIT_MODE: AuditMode;
/** Resolve an arbitrary string to a valid AuditMode, falling back to default. */
export declare function resolveAuditMode(raw: string | undefined | null): AuditMode;
/** Check if a mode uses the deep crawler (deep, max, or ultra). */
export declare function isDeepCrawlMode(mode: AuditMode): boolean;
/** Check if a mode uses the max crawler (max or ultra). */
export declare function isMaxCrawlMode(mode: AuditMode): boolean;
