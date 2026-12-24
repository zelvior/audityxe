export type SiteType = "marketing" | "saas" | "blog" | "ecommerce" | "docs" | "portfolio" | "other";
export type SiteTypeConfidence = "high" | "medium" | "low";
export interface SiteContext {
    siteType: SiteType;
    siteTypeConfidence: SiteTypeConfidence;
    isLoginPage: boolean;
    isWebApp: boolean;
    isBlogOrContent: boolean;
    isEcommerce: boolean;
    isCommercial: boolean;
    hasContactInfo: boolean;
    hasPrivacyLink: boolean;
    hasTermsLink: boolean;
    hasCookiePolicyLink: boolean;
    hasCookieConsentBanner: boolean;
    hasAnalyticsScripts: boolean;
    hasTrackingScripts: boolean;
    hasNewsletterSignup: boolean;
    hasSearchFeature: boolean;
    hasUserGeneratedContent: boolean;
    hasPaymentForms: boolean;
    hasContactForm: boolean;
    hasLoginForm: boolean;
    hasSignupForm: boolean;
}
export declare function detectSiteContext(url: string, html: string, isHomepage: boolean): SiteContext;
