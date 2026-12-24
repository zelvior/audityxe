import { AuditResult } from "./types";
/**
 * Everything in AuditResult, reshaped into one complete, stable export
 * shape. Both the JSON download and the PDF generator read from this
 * same builder so they can never silently diverge — if a field gets
 * added to AuditResult, it should be added here once, and both exports
 * pick it up.
 */
export declare function buildAuditExportPayload(result: AuditResult): {
    schemaVersion: string;
    meta: {
        tool: string;
        generatedAt: string;
        url: string;
        crawlMode: "fast" | "deep" | "max" | "ultra";
        schemaUrl: string;
    };
    overall: number;
    securityGrade: import("./types").SecurityGrade | null;
    scoringMethodology: string | null;
    verdict: string;
    categories: import("./types").CategoryScore[];
    summary: {
        modulesAudited: number;
        modulesGood: number;
        modulesWarning: number;
        modulesCritical: number;
        findings: {
            pass: number;
            warn: number;
            fail: number;
            unverified: number;
        };
        failsBySeverity: {
            critical: number;
            high: number;
            medium: number;
            low: number;
        };
        fixesGenerated: number;
    };
    siteContext: {
        siteType: string;
        label: string;
        reasons: string[];
        confidence: "high" | "medium" | "low";
    } | null;
    modules: {
        id: string;
        label: string;
        status: "warning" | "critical" | "good";
        score: number | null;
        summary: string;
        findings: {
            label: string;
            status: "pass" | "warn" | "fail";
            severity: "critical" | "high" | "medium" | "low" | null;
            unverifiable: boolean;
            confidence: "high" | "medium" | "low";
            detail: string;
            evidence: string | null;
        }[];
    }[];
    fixes: import("./types").FixItem[];
    banner: {
        aiGenerated: boolean;
        headline: string;
        tagline: string;
        accentWord: string;
        layout: "centered-badge" | "left-stacked";
    };
    performance: {
        fetched: boolean;
        attempted: boolean;
        errorMessage: string | null;
        locked: boolean;
        lockReason: "not_confirmed" | "weekly_limit" | "byok_required" | null;
        note: string;
        scores: {
            performance: number | null;
            accessibility: number | null;
            bestPractices: number | null;
            seo: number | null;
            desktopPerformance: number | null;
            desktopAccessibility: number | null;
            desktopBestPractices: number | null;
            desktopSeo: number | null;
        } | null;
        coreWebVitals: {
            lcpMs: number | null;
            clsScore: number | null;
            tbtMs: number | null;
            fcpMs: number | null;
            speedIndexMs: number | null;
            inpMs?: number | null;
        } | null;
        fieldData: {
            available: boolean;
            scope: "page" | "origin" | null;
            lcpMs: number | null;
            clsScore: number | null;
            fcpMs: number | null;
            inpMs: number | null;
            overallCategory: "FAST" | "AVERAGE" | "SLOW" | null;
        } | null;
        topIssues: {
            id: string;
            title: string;
            description: string;
        }[];
        finalScreenshotAvailable: boolean;
        finalScreenshotDesktopAvailable: boolean;
    };
    crux: {
        available: boolean;
        reason: "not_configured" | "invalid_url" | "no_data" | "not_enabled" | "request_failed" | null;
        origin: string | null;
        url: string | null;
        scope: "url" | "origin" | null;
        collectionPeriod: {
            firstDate: string | null;
            lastDate: string | null;
        } | null;
        metrics: import("./types").CruxMetric[];
    };
    promo: {
        locked: boolean;
        lockReason: "plan" | "byok_missing" | "byok_failed" | null;
        xPost: string | null;
        linkedinPost: string | null;
    };
    competitor: {
        url: string;
        overall: number;
        categories: import("./types").CategoryScore[];
        summary: string[];
        error: string | null;
    } | null;
    usage: {
        used: number;
        limit: number;
        remaining: number;
        plan: string;
    } | null;
};
export type AuditExportPayload = ReturnType<typeof buildAuditExportPayload>;
