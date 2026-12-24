import { CheckFinding } from "./types";
import { SiteContext } from "./site-context";
export interface LegalPagePresence {
    hasPrivacyLink: boolean;
    hasTermsLink: boolean;
    hasCookiePolicyLink: boolean;
    hasContactLink: boolean;
    privacyPageExistsUnlinked: string | null;
    termsPageExistsUnlinked: string | null;
    cookiePolicyExistsUnlinked: string | null;
}
export declare function extractLegalPagePresence(html: string, baseUrl?: string): Omit<LegalPagePresence, "privacyPageExistsUnlinked" | "termsPageExistsUnlinked" | "cookiePolicyExistsUnlinked">;
export declare function probeLegalPages(baseUrl: string, html: string, allowLocal?: boolean): Promise<LegalPagePresence>;
export declare function analyzeSiteContext(url: string, html: string, isHomepage: boolean, legalPresence?: LegalPagePresence): {
    findings: CheckFinding[];
    context: SiteContext;
};
