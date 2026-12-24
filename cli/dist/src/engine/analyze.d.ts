import { AuditModule, AuditResult, CategoryKey, CategoryScore, CheckFinding, FixItem, SecurityGrade } from "./types";
import { detectSiteContext, SiteContext } from "./site-context";
import { SsrfBlockedError } from "./url-safety";
export interface FetchSnapshot {
    requestedUrl: string;
    finalUrl: string;
    statusCode: number;
    headers: Record<string, string>;
    setCookieHeaders: string[];
    html: string;
    ttfbMs: number;
    totalFetchMs: number;
    redirectChain: {
        url: string;
        status: number;
        location: string | null;
        server: string | null;
        xPoweredBy: string | null;
        via: string | null;
        timingMs: number;
    }[];
    httpsUpgradeMissing: boolean;
    httpsDowngradeDetected: boolean;
    redirectLoopDetected: boolean;
    cookiesOmittedPossiblyBotGated: boolean;
    htmlSizeBytes?: number;
    contentEncoding?: string | null;
    transferEncoding?: string | null;
    altSvc?: string | null;
    error?: string;
}
export interface CategoryCheckResult {
    key: CategoryKey;
    score: number;
    findings: CheckFinding[];
    metrics: Record<string, number | boolean | string | null>;
}
export declare function normalizeAuditUrl(rawUrl: string, options?: {
    allowLocal?: boolean;
}): string;
/**
 * Fetches a URL following redirects manually so we can measure TRUE TTFB
 * (time until headers of the final 2xx HTML response arrive — NOT full body
 * download + redirects!) and detect redirect loops, missing HTTPS upgrades,
 * and HTTPS -> HTTP downgrades accurately.
 */
export declare function fetchPageSnapshot(targetUrl: string, timeoutMs?: number, allowLocal?: boolean): Promise<FetchSnapshot>;
export interface HtmlContentAnalysis {
    hasDoctype: boolean;
    mixedContentUrls: string[];
    totalImages: number;
    imagesMissingAlt: number;
    hasInputImageMissingAlt: boolean;
    hasAreaMissingAlt: boolean;
    h1Count: number;
    h1Texts: string[];
    headingOrderIssues: string[];
    formsCount: number;
    formFieldsTotal: number;
    formFieldsUnlabeled: number;
    hasMetaRefreshRedirect: boolean;
    hasSkipLink: boolean;
    titleText: string;
    titleLength: number;
    metaDescription: string;
    metaDescriptionLength: number;
    isNoindex: boolean;
    hasCanonical: boolean;
    hasViewport: boolean;
    hasLangAttribute: boolean;
    wordCount: number;
    isJsRenderedShell: boolean;
    ctaCount: number;
    hasAboveFoldCta: boolean;
    readability: {
        skippedNonLatin: boolean;
        fleschReadingEase: number | null;
        avgWordsPerSentence: number | null;
        label: string;
    };
}
export declare function analyzeHtmlStructureAndContent(html: string, xRobotsTag?: string | null): HtmlContentAnalysis;
export declare function computeReadability(text: string): HtmlContentAnalysis["readability"];
export interface SecurityHeadersAnalysis {
    findings: CheckFinding[];
    score: number;
    grade: SecurityGrade;
    metrics: {
        hasHsts: boolean;
        hstsMaxAge: number | null;
        hstsIncludeSubDomains: boolean;
        hstsPreload: boolean;
        hstsPreloadReady: boolean;
        hasCsp: boolean;
        cspStrict: boolean;
        cspHasFrameAncestors: boolean;
        cspQualityScore: number | null;
        cspQualityNotes: string[];
        hasXFrameOptions: boolean;
        xFrameOptionsValid: boolean;
        hasNosniff: boolean;
        nosniffValid: boolean;
        referrerPolicy: string | null;
        referrerPolicyValid: boolean;
        coopEffective: boolean;
        coepEffective: boolean;
        corpEffective: boolean;
        corpValue: string | null;
        permissionsPolicyUnsafeWildcards: string[];
        serverVersionDisclosed: string | null;
        poweredByVersionDisclosed: string | null;
        corsWildcardPublicHtml: boolean;
        cacheControlPublicOnSensitivePage: boolean;
        cachingDirectives: string[];
    };
}
/**
 * Deterministic A+ to F security header grade derived strictly from verified
 * response headers, HTTPS status, CORS posture, and cache safety.
 */
export declare function computeSecurityHeadersGrade(analysis: Pick<SecurityHeadersAnalysis, "score" | "metrics">, options: {
    isHttps: boolean;
    hasCriticalExposure?: boolean;
}): SecurityGrade;
export declare function analyzeSecurityHeaders(headers: Record<string, string>, finalUrl: string, html: string, siteContext?: SiteContext, corsProbe?: {
    originReflected: boolean;
    reflectWithCredentials: boolean;
    nullOriginWithCredentials: boolean;
    staticWildcardWithCredentials: boolean;
}): SecurityHeadersAnalysis;
export declare function probeActiveCors(targetUrl: string, timeoutMs?: number, allowLocal?: boolean): Promise<{
    originReflected: boolean;
    reflectWithCredentials: boolean;
    nullOriginWithCredentials: boolean;
    staticWildcardWithCredentials: boolean;
}>;
export declare function analyzeRedirectsAndCookies(snapshot: FetchSnapshot, siteContext?: SiteContext): CheckFinding[];
export declare function parseSingleSetCookie(raw: string): {
    name: string;
    hasSecure: boolean;
    hasHttpOnly: boolean;
    sameSite: "strict" | "lax" | "none" | null;
} | null;
export declare function scoreFromFindings(findings: CheckFinding[], baseScore?: number): number;
export declare function deriveCategoriesAndOverall(input: {
    snapshot: FetchSnapshot;
    htmlAnalysis: HtmlContentAnalysis;
    secHeaders: SecurityHeadersAnalysis;
    siteContext: SiteContext;
    modules: AuditModule[];
    aeoBlockedCount: number;
    lighthousePerfScore: number | null;
    lighthouseA11yScore: number | null;
    lighthouseSeoScore: number | null;
    lighthouseDesktopPerfScore: number | null;
}): {
    categories: CategoryScore[];
    overall: number;
};
export declare function buildFixesFromSnapshot(snapshot: FetchSnapshot, htmlAnalysis: HtmlContentAnalysis, secHeaders: SecurityHeadersAnalysis, extra?: {
    tlsFailed?: boolean;
    cookieIssues?: string[];
    xRobotsNoindex?: boolean;
    a11yIssues?: string[];
}): FixItem[];
export interface AuditOptions {
    includePromo?: boolean;
    promoLockReason?: "plan" | "byok_missing";
    includePageSpeed?: boolean;
    pageSpeedLockReason?: "not_confirmed" | "weekly_limit" | "byok_required";
    byok?: {
        apiKey: string;
        baseUrl?: string | null;
        model?: string | null;
    };
    psiByokKey?: string | null;
    cruxByokKey?: string | null;
    crawlMode?: "fast" | "deep" | "max" | "ultra";
    onProgress?: (step: string) => void;
    /** Allow localhost in local test suites only; false in production. */
    allowLocal?: boolean;
}
export declare function runAudit(rawUrl: string, competitorRawUrl?: string, options?: AuditOptions): Promise<AuditResult>;
export { detectSiteContext, SsrfBlockedError };
