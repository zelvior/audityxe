import { BrokenLinkFinding, CheckFinding, ImageCheckFinding } from "./types";
export interface HttpMethodsResult {
    findings: CheckFinding[];
    allowHeader: string | null;
    methods: string[];
    traceVulnerable: boolean;
    optionsUnverifiable: boolean;
}
export declare function checkHttpMethods(targetUrl: string, timeoutMs?: number, allowLocal?: boolean): Promise<HttpMethodsResult>;
export interface SensitivePathHit {
    path: string;
    label: string;
    status: number;
    severity: "critical" | "high";
    detail: string;
}
export interface SensitivePathsResult {
    findings: CheckFinding[];
    exposedPaths: SensitivePathHit[];
    directoryListingDetected: boolean;
    /** True when a site returned SPA-style 200 HTML on probes, verifying soft-404 filtering works. */
    soft404Detected: boolean;
}
export declare function checkSensitivePaths(baseUrl: string, homepageHtml: string, timeoutMs?: number, allowLocal?: boolean): Promise<SensitivePathsResult>;
export declare function checkBrokenLinks(html: string, baseUrl: string, timeoutMs?: number, allowLocal?: boolean): Promise<{
    findings: CheckFinding[];
    brokenLinks: BrokenLinkFinding[];
    checkedCount: number;
    inconclusiveCount: number;
}>;
export declare function checkImages(html: string, baseUrl: string, maxImages?: number, timeoutMs?: number, allowLocal?: boolean): Promise<{
    findings: CheckFinding[];
    heavyImages: ImageCheckFinding[];
    brokenImages: ImageCheckFinding[];
    checkedCount: number;
}>;
export interface AuxiliaryChecks {
    securityTxt: {
        exists: boolean;
        valid: boolean;
        expired: boolean | null;
        unverifiable: boolean;
        url: string;
        detail: string;
    };
    adsTxt: {
        exists: boolean;
        valid: boolean;
        unverifiable: boolean;
        detail: string;
    };
    sourceMapsExposed: {
        found: boolean;
        maps: string[];
        unverifiable: boolean;
    };
    favicon: {
        exists: boolean;
        viaLinkTag: boolean;
        brokenLinkTag: boolean;
        unverifiable: boolean;
    };
    webManifest: {
        declared: boolean;
        valid: boolean;
        brokenDeclared: boolean;
        relevant: boolean;
        unverifiable: boolean;
    };
    socialImage: {
        declared: boolean;
        resolvedUrl: string | null;
        accessible: boolean | null;
        relativeUnresolved: boolean;
        unverifiable: boolean;
    };
    llmsTxt: {
        exists: boolean;
        valid: boolean;
        unverifiable: boolean;
        detail: string;
    };
}
export declare function validateSecurityTxtBody(ct: string, body: string): {
    valid: boolean;
    expired: boolean | null;
    detail: string;
};
export declare function validateAdsTxtBody(ct: string, body: string): boolean;
export declare function validateLlmsTxtBody(ct: string, body: string): boolean;
export declare function validateSourceMapBody(ct: string, body: string): boolean;
export declare function checkAuxiliaryFiles(html: string, baseUrl: string, timeoutMs?: number, allowLocal?: boolean): Promise<{
    auxiliary: AuxiliaryChecks;
    findings: CheckFinding[];
}>;
