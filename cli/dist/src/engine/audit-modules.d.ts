import { AuditModule, AuditModuleFinding, CruxSummary, PageSpeedSummary } from "./types";
import { analyzeHtmlStructureAndContent, analyzeRedirectsAndCookies, analyzeSecurityHeaders, FetchSnapshot, HtmlContentAnalysis, SecurityHeadersAnalysis } from "./analyze";
import { checkAuxiliaryFiles } from "./network-checks";
import { analyzeSiteContext, LegalPagePresence } from "./legal-pages";
import { SiteContext } from "./site-context";
import { TlsCertInfo } from "./tls-check";
import { DnsSecurityResult } from "./dns-security";
import { EmailAuthInfo } from "./dns-email-auth";
import { DeepSignals, ResponseMetaInput } from "./deep-signals";
export declare function statusFromFindings(findings: AuditModuleFinding[]): {
    status: "good" | "warning" | "critical";
    score: number | null;
};
export declare function buildTlsModule(targetUrl: string, hostname: string): Promise<{
    module: AuditModule;
    tls: TlsCertInfo;
}>;
export declare function buildDnsSecurityModule(hostname: string): Promise<{
    module: AuditModule;
    dnsSec: DnsSecurityResult;
}>;
export declare function buildEmailAuthModule(hostname: string): Promise<{
    module: AuditModule;
    emailAuth: EmailAuthInfo;
}>;
export declare function buildSecurityModule(snapshot: FetchSnapshot, siteContext: SiteContext, corsProbe?: {
    originReflected: boolean;
    reflectWithCredentials: boolean;
    nullOriginWithCredentials: boolean;
    staticWildcardWithCredentials: boolean;
}, allowLocal?: boolean): Promise<{
    module: AuditModule;
    secHeaders: SecurityHeadersAnalysis;
    htmlAnalysis: HtmlContentAnalysis;
    cookieIssues: string[];
}>;
export declare function buildSiteContextModule(url: string, html: string, isHomepage: boolean, legalPresence?: LegalPagePresence): {
    module: AuditModule;
    context: SiteContext;
};
export interface RobotsAiCrawlerSummary {
    fetched: boolean;
    checkedCrawlers: string[];
    blockedCrawlers: string[];
    blocksAllStar: boolean;
}
export declare function evaluateAiCrawlersInRobotsTxt(robotsTxt: string | null): RobotsAiCrawlerSummary;
export declare function buildDeepSignalModules(html: string, finalUrl: string, headers: Record<string, string>, robotsTxt: string | null, auxiliary?: Awaited<ReturnType<typeof checkAuxiliaryFiles>>["auxiliary"], responseMeta?: ResponseMetaInput): {
    modules: AuditModule[];
    signals: DeepSignals;
    robotsAiCrawlers: RobotsAiCrawlerSummary;
};
export declare function buildPageSpeedModule(psi: PageSpeedSummary): AuditModule;
export declare function buildCruxModule(crux: CruxSummary): AuditModule;
export declare function buildTechnicalAndSeoModules(finalUrl: string, html: string, htmlAnalysis: HtmlContentAnalysis, mode: "fast" | "deep" | "max" | "ultra", allowLocal?: boolean): Promise<{
    modules: AuditModule[];
    robotsTxt: string | null;
    auxiliary: Awaited<ReturnType<typeof checkAuxiliaryFiles>>["auxiliary"];
}>;
export { analyzeSiteContext, analyzeSecurityHeaders, analyzeHtmlStructureAndContent, analyzeRedirectsAndCookies };
