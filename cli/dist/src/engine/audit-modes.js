"use strict";
/**
 * Audit mode configuration — single source of truth for the four crawl
 * depths. Every module, check, timeout, UI control, and export reads its
 * behavior from here so the modes can never drift apart.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_AUDIT_MODE = exports.AUDIT_MODE_ORDER = exports.AUDIT_MODES = void 0;
exports.resolveAuditMode = resolveAuditMode;
exports.isDeepCrawlMode = isDeepCrawlMode;
exports.isMaxCrawlMode = isMaxCrawlMode;
exports.AUDIT_MODES = {
    fast: {
        id: "fast",
        label: "Fast",
        description: "Homepage + bounded sample, fastest",
        maxPages: 6,
        maxDepth: 1,
        maxConcurrentFetches: 3,
        requestTimeoutMs: 6000,
        maxLinksPerPage: 40,
        crawlBudgetMs: 0,
        useCheerio: true,
        respectRobots: true,
        retries: 0,
        sitemapSeeding: true,
        overallTimeoutMs: 30000,
        competitorTimeoutMs: 60000,
        psiTimeoutMs: 82000,
        competitorPsiTimeoutMs: 88000,
    },
    deep: {
        id: "deep",
        label: "Deep",
        description: "Up to 25 pages, 3 hops, full DOM parsing",
        maxPages: 25,
        maxDepth: 3,
        maxConcurrentFetches: 5,
        requestTimeoutMs: 5000,
        maxLinksPerPage: 60,
        crawlBudgetMs: 40000,
        useCheerio: true,
        respectRobots: true,
        retries: 1,
        sitemapSeeding: true,
        overallTimeoutMs: 60000,
        competitorTimeoutMs: 75000,
        psiTimeoutMs: 85000,
        competitorPsiTimeoutMs: 88000,
    },
    max: {
        id: "max",
        label: "Max",
        description: "Up to 50 pages, 5 hops, maximum coverage",
        maxPages: 50,
        maxDepth: 5,
        maxConcurrentFetches: 8,
        requestTimeoutMs: 7000,
        maxLinksPerPage: 100,
        crawlBudgetMs: 80000,
        useCheerio: true,
        respectRobots: true,
        retries: 2,
        sitemapSeeding: true,
        overallTimeoutMs: 90000,
        competitorTimeoutMs: 105000,
        psiTimeoutMs: 115000,
        competitorPsiTimeoutMs: 120000,
    },
    ultra: {
        id: "ultra",
        label: "Ultra",
        description: "Up to 100 pages, 8 hops, high concurrency",
        maxPages: 100,
        maxDepth: 8,
        maxConcurrentFetches: 12,
        requestTimeoutMs: 6000,
        maxLinksPerPage: 150,
        crawlBudgetMs: 120000,
        useCheerio: true,
        respectRobots: true,
        retries: 3,
        sitemapSeeding: true,
        overallTimeoutMs: 150000,
        competitorTimeoutMs: 165000,
        psiTimeoutMs: 175000,
        competitorPsiTimeoutMs: 180000,
    },
};
/** Ordered list for UI rendering. */
exports.AUDIT_MODE_ORDER = ["fast", "deep", "max", "ultra"];
/** Default mode. */
exports.DEFAULT_AUDIT_MODE = "fast";
/** Resolve an arbitrary string to a valid AuditMode, falling back to default. */
function resolveAuditMode(raw) {
    if (raw === "deep" || raw === "max" || raw === "ultra" || raw === "fast")
        return raw;
    return exports.DEFAULT_AUDIT_MODE;
}
/** Check if a mode uses the deep crawler (deep, max, or ultra). */
function isDeepCrawlMode(mode) {
    return mode === "deep" || mode === "max" || mode === "ultra";
}
/** Check if a mode uses the max crawler (max or ultra). */
function isMaxCrawlMode(mode) {
    return mode === "max" || mode === "ultra";
}
