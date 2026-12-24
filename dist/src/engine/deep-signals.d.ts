/**
 * Deep, synchronous, DOM-based signal extraction from already-fetched
 * HTML. No network calls here — everything is derived from the single
 * HTML response Audityxe already has in memory. Real async probes
 * (broken links, image HEAD checks, ads.txt) live in network-checks.ts.
 */
export interface AccessibilitySignals {
    htmlLangValue: string | null;
    totalFormInputs: number;
    inputsWithoutLabel: number;
    totalButtons: number;
    buttonsWithoutAccessibleName: number;
    totalLinks: number;
    linksWithoutAccessibleName: number;
    /** Links whose entire visible text is a non-descriptive phrase like
     * "click here" or "read more" — a real SEO and screen-reader-
     * navigation problem (screen readers can list all links on a page
     * out of context, so "click here" ×5 tells a blind user nothing
     * about where each one goes), distinct from having no accessible
     * name at all. */
    genericLinkTextCount: number;
    hasSkipLink: boolean;
    positiveTabindexCount: number;
    ariaHiddenOnBodyOrHtml: boolean;
    imagesWithGenericAlt: number;
    iframesWithoutTitle: number;
    /** `outline: none`/`outline: 0` on focusable controls with no visible
     * `:focus`/`:focus-visible` replacement found in inline `<style>` blocks. */
    suppressesFocusOutlineWithoutReplacement: boolean;
    /** True when external `<link rel="stylesheet">` tags exist — tells the
     * accessibility module that focus-visible replacements or `@media`
     * rules may live in an external stylesheet we don't fetch. */
    hasExternalStylesheets: boolean;
    /** WCAG 2.2 static DOM quick-wins */
    duplicateIdCount: number;
    duplicateIds: string[];
    hasMainLandmark: boolean;
    emptyHeadingCount: number;
    javascriptVoidLinkCount: number;
    ariaTypoIssues: string[];
    missingAutocompleteCount: number;
    missingAutocompleteFields: string[];
}
export interface TechStackSignals {
    generator: string | null;
    generatorVersion: string | null;
    detectedCMS: string | null;
    detectedCMSVersion: string | null;
    detectedFrameworks: string[];
    detectedCssFrameworks: string[];
    detectedEcommercePlatforms: string[];
    detectedPageBuilders: string[];
    detectedAnalytics: string[];
    detectedTagManagers: string[];
    detectedAbTestingTools: string[];
    detectedCookieConsentTools: string[];
    jqueryDetected: boolean;
    detectedCDNs: string[];
    hostingProvider: string | null;
    /** How many independent signals corroborate the primary CMS/framework
     * call — a single loose regex match is a guess, three concurring
     * signals (generator tag + asset paths + cookie name) is confident. */
    confidence: "high" | "medium" | "low";
}
export interface HtmlStructureSignals {
    hasHeaderTag: boolean;
    hasNavTag: boolean;
    hasMainTag: boolean;
    hasFooterTag: boolean;
    hasArticleOrSection: boolean;
    semanticTagCount: number;
    divCount: number;
    totalElementCount: number;
    divRatio: number;
    totalIdCount: number;
    duplicateIdCount: number;
    deprecatedTagsUsed: string[];
    commentCount: number;
    /** More than one `<head> <title>` tag (excludes `<svg><title>` accessibility titles!). */
    duplicateTitleTagCount: number;
    duplicateCanonicalTagCount: number;
}
export interface ThirdPartyScriptSignals {
    externalScriptDomains: string[];
    analyticsScripts: string[];
    adScripts: string[];
    chatWidgetScripts: string[];
    fontScripts: string[];
    tagManagerScripts: string[];
    otherThirdPartyScripts: string[];
    totalExternalScripts: number;
}
export interface SriSignals {
    crossOriginScriptCount: number;
    crossOriginScriptsMissingIntegrity: number;
    crossOriginStylesheetCount: number;
    crossOriginStylesheetsMissingIntegrity: number;
}
export interface SocialMetaSignals {
    ogType: string | null;
    ogUrl: string | null;
    ogSiteName: string | null;
    ogImageUrl: string | null;
    twitterCard: string | null;
    twitterSite: string | null;
    twitterCreator: string | null;
    twitterImageUrl: string | null;
    facebookAppId: boolean;
}
export interface MonetizationSignals {
    adSenseDetected: boolean;
    otherAdNetworksDetected: string[];
    affiliateLinkCount: number;
    donationPlatformsDetected: string[];
    paymentProcessorsDetected: string[];
    hasPricingSignals: boolean;
    hasCartOrCheckoutSignals: boolean;
}
export interface StructuredDataSignals {
    blockCount: number;
    parseErrorCount: number;
    types: string[];
    hasOrganization: boolean;
    hasAuthorEntitySchema: boolean;
    hasBreadcrumb: boolean;
    hasProduct: boolean;
    hasArticle: boolean;
    hasFaqPage: boolean;
    hasHowTo: boolean;
    hasSpeakable: boolean;
    hasLocalBusiness: boolean;
    hasWebSite: boolean;
    hasReview: boolean;
    missingRequiredFieldsByType: Record<string, string[]>;
}
export interface AnswerReadinessSignals {
    questionHeadingCount: number;
    questionHeadingSamples: string[];
    hasDirectAnswerLead: boolean;
}
export interface ImageOptimizationSignals {
    total: number;
    missingDimensions: number;
    modernFormatCount: number;
    legacyFormatCount: number;
    lazyLoadedCount: number;
    srcsetUsageCount: number;
    dataUriCount: number;
}
export interface MobileSignals {
    viewportContent: string | null;
    viewportHasWidthDevice: boolean;
    viewportAllowsUserScaling: boolean;
    mediaQueryCount: number;
    responsiveClassHintCount: number;
    hasExternalStylesheets: boolean;
    hasContainerQueriesOrFluidCss: boolean;
    appleTouchIconCount: number;
    hasMaskIcon: boolean;
    touchIconSizes: string[];
}
export interface VibeCodedSignals {
    purpleBlueGradientHints: number;
    gradientDeclarationCount: number;
    gradientTextHints: number;
    glassmorphismHints: number;
    emojiInHeadingOrButtonCount: number;
    pillBadgeAboveHeadingHints: number;
    genericIconRowHints: number;
    scrollFadeInAnimationHints: number;
    cursorGlowOrParticleHints: number;
    hoverOpacityFadeHints: number;
    grainyTextureHints: number;
    largeRadiusHints: number;
    interFontOnlyHint: boolean;
    spaceGroteskInstrumentSerifPairHint: boolean;
    emDashCount: number;
    buzzwordCount: number;
    buzzwordsFound: string[];
    loremIpsumHint: boolean;
    distinctFontFamilyCount: number;
    /** Weighted, specificity-aware score (0-16+) so single standard design choices
     * never falsely escalate hand-crafted sites to critical. */
    totalSignalCount: number;
}
export interface CspOriginSignals {
    scriptOrigins: string[];
    styleOrigins: string[];
    imageOrigins: string[];
    frameOrigins: string[];
    fontOrigins: string[];
    connectOrigins: string[];
}
export interface LinkAndCrawlerSignals {
    blankTargetLinkCount: number;
    blankTargetMissingNoopener: number;
    xRobotsTagValue: string | null;
    xRobotsTagBlocksIndexing: boolean;
    /** True only when the HTTP-header-level directive and the HTML
     * meta-tag-level directive actively disagree on noindex — not just
     * "one exists and the other doesn't," which would flag the (very
     * common and totally fine) case of a site only using one or the
     * other. */
    metaRobotsVsHeaderConflict: boolean;
    aiTrainingOptOut: boolean;
}
export interface HtmlPerformanceSignals {
    /** `<script src="...">` inside `<head>` without defer, async, or type="module". */
    renderBlockingHeadScripts: string[];
    /** Above-the-fold / hero non-lazy images lacking `fetchpriority="high"`. */
    heroImgCount: number;
    heroImgMissingFetchPriority: number;
    heroImgMissingFetchPrioritySamples: string[];
    /** `<link rel="preload" ...>` count and excessive flag (> 4). */
    preloadCount: number;
    excessivePreloads: boolean;
    /** Font loading `font-display: swap` hygiene. */
    fontDisplaySwapChecked: boolean;
    googleFontsMissingDisplaySwap: number;
    inlineFontFaceMissingDisplaySwap: number;
    /** Transfer compression (`br`, `gzip`, `deflate`, `zstd`). */
    htmlSizeBytes: number | null;
    contentEncoding: string | null;
    transferEncoding: string | null;
    isCompressed: boolean | null;
    /** HTTP/3 (Alt-Svc) hint. */
    altSvcHeader: string | null;
    supportsHttp3Hint: boolean;
}
export interface HreflangEntry {
    lang: string;
    href: string;
}
export interface SeoAdvancedSignals {
    /** RSS / Atom feed autodiscovery links (`<link rel="alternate" type="application/rss+xml">`). */
    feedAutodiscoveryUrls: {
        url: string;
        type: string;
        title: string | null;
    }[];
    /** `hreflang` link validation. */
    hreflangCount: number;
    hreflangInvalidCodes: string[];
    hreflangHasXDefault: boolean;
    hreflangRelativeUrls: string[];
    hreflangMissingSelfRef: boolean;
    hreflangIssues: string[];
    /** Canonical vs `og:url` mismatch (normalized ignoring trailing slash and http->https). */
    canonicalUrl: string | null;
    ogUrl: string | null;
    canonicalVsOgUrlMismatch: boolean;
    /** Schema.org Rich Results missing required/recommended fields. */
    richResultIssues: {
        type: string;
        missing: string[];
    }[];
}
export interface DeepSignals {
    accessibility: AccessibilitySignals;
    techStack: TechStackSignals;
    htmlStructure: HtmlStructureSignals;
    thirdPartyScripts: ThirdPartyScriptSignals;
    socialMeta: SocialMetaSignals;
    monetization: MonetizationSignals;
    structuredData: StructuredDataSignals;
    answerReadiness: AnswerReadinessSignals;
    images: ImageOptimizationSignals;
    mobile: MobileSignals;
    vibeCoded: VibeCodedSignals;
    sri: SriSignals;
    cspOrigins: CspOriginSignals;
    linkSafety: LinkAndCrawlerSignals;
    htmlPerformance: HtmlPerformanceSignals;
    seoAdvanced: SeoAdvancedSignals;
}
export interface ResponseMetaInput {
    htmlSizeBytes?: number | null;
    contentEncoding?: string | null;
    transferEncoding?: string | null;
    altSvc?: string | null;
}
export declare function extractDeepSignals(html: string, serverHeaderValue?: string | null, xRobotsTagValue?: string | null, baseUrl?: string, responseMeta?: ResponseMetaInput): DeepSignals;
