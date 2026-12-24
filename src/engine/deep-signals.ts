/**
 * Deep, synchronous, DOM-based signal extraction from already-fetched
 * HTML. No network calls here — everything is derived from the single
 * HTML response Audityxe already has in memory. Real async probes
 * (broken links, image HEAD checks, ads.txt) live in network-checks.ts.
 */

import type * as cheerio from "cheerio";
import type { Element } from "domhandler";
import { ParsedHtmlDocument, hasNoindexDirective, parseHtmlDocument, stripHtmlComments } from "./html-parse";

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
  modernFormatCount: number; // webp / avif referenced in src or srcset
  legacyFormatCount: number; // jpg / jpeg / png / gif / bmp referenced in src
  lazyLoadedCount: number;
  srcsetUsageCount: number;
  dataUriCount: number; // inline base64 images bloating HTML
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
  largeRadiusHints: number; // 20px-24px+ rounded corners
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
  feedAutodiscoveryUrls: { url: string; type: string; title: string | null }[];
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
  richResultIssues: { type: string; missing: string[] }[];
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

const ANALYTICS_PATTERNS: [RegExp, string][] = [
  [/google-analytics\.com|googletagmanager\.com\/gtag|gtag\(/i, "Google Analytics"],
  [/plausible\.io/i, "Plausible"],
  [/_vercel\/insights|va\.vercel-scripts\.com/i, "Vercel Analytics"],
  [/static\.cloudflareinsights\.com/i, "Cloudflare Web Analytics"],
  [/posthog\.com|posthog-js/i, "PostHog"],
  [/usefathom\.com|cdn\.usefathom/i, "Fathom Analytics"],
  [/umami(?:\.is|\.js|\/script\.js)/i, "Umami"],
  [/cdn\.segment\.com/i, "Segment"],
  [/static\.hotjar\.com/i, "Hotjar"],
  [/cdn\.amplitude\.com/i, "Amplitude"],
  [/mixpanel\.com/i, "Mixpanel"],
  [/analytics\.tiktok\.com/i, "TikTok Pixel"],
  [/connect\.facebook\.net.*fbevents/i, "Meta Pixel"],
  [/snap\.licdn\.com/i, "LinkedIn Insight Tag"],
  [/static\.ads-twitter\.com/i, "X/Twitter Pixel"],
  [/ct\.pinterest\.com/i, "Pinterest Tag"],
  [/bat\.bing\.com/i, "Microsoft Clarity / Bing UET"],
  [/clarity\.ms/i, "Microsoft Clarity"],
  [/matomo\.js|piwik\.js/i, "Matomo"],
];

const AD_NETWORK_PATTERNS: [RegExp, string][] = [
  [/pagead2\.googlesyndication\.com|adsbygoogle/i, "Google AdSense"],
  [/googletagservices\.com|doubleclick\.net/i, "Google Ad Manager / DoubleClick"],
  [/ezoic\.net|ezojs\.com/i, "Ezoic"],
  [/scripts\.mediavine\.com/i, "Mediavine"],
  [/cdn\.adthrive\.com|adthrive/i, "AdThrive / Raptive"],
  [/monetag\.com|vemtoutcheck|groleegni\.net/i, "Monetag"],
  [/propellerads\.com/i, "PropellerAds"],
  [/taboola\.com/i, "Taboola"],
  [/outbrain\.com/i, "Outbrain"],
];

const CHAT_WIDGET_PATTERNS: [RegExp, string][] = [
  [/widget\.intercom\.io/i, "Intercom"],
  [/embed\.tawk\.to/i, "Tawk.to"],
  [/js\.driftt\.com|drift\.com/i, "Drift"],
  [/widget\.crisp\.chat/i, "Crisp"],
  [/static\.zdassets\.com|zendesk/i, "Zendesk Chat"],
  [/embed\.hubspot\.com|js\.hs-scripts\.com/i, "HubSpot Chat"],
];

const FONT_PATTERNS: [RegExp, string][] = [
  [/fonts\.googleapis\.com|fonts\.gstatic\.com/i, "Google Fonts"],
  [/use\.typekit\.net/i, "Adobe Fonts (Typekit)"],
  [/fonts\.cdnfonts\.com/i, "CDN Fonts"],
];

const TAG_MANAGER_PATTERNS: [RegExp, string][] = [
  [/googletagmanager\.com\/gtm\.js/i, "Google Tag Manager"],
  [/cdn\.segment\.com\/analytics\.js/i, "Segment (tag orchestration)"],
];

const CMS_PATTERNS: [RegExp, string][] = [
  [/wp-content|wp-includes/i, "WordPress"],
  [/cdn\.shopify\.com|Shopify\.theme/i, "Shopify"],
  [/static\.wixstatic\.com|wix\.com/i, "Wix"],
  [/squarespace\.com|static1\.squarespace/i, "Squarespace"],
  [/webflow\.com|\.webflow\.io/i, "Webflow"],
  [/duda\.co/i, "Duda"],
  [/joomla/i, "Joomla"],
  [/\/sites\/default\/files/i, "Drupal"],
  [/ghost\.io|content="Ghost/i, "Ghost"],
  [/typo3conf|typo3temp/i, "TYPO3"],
  [/umbraco/i, "Umbraco"],
  [/craftcms|craft-cms/i, "Craft CMS"],
  [/sitecore/i, "Sitecore"],
  [/contentful/i, "Contentful"],
  [/sanity\.io|sanity-cdn/i, "Sanity"],
  [/prismic\.io/i, "Prismic"],
  [/hubspot\.net|hs-sites\.com/i, "HubSpot CMS"],
  [/bigcommerce\.com/i, "BigCommerce"],
  [/magento|Mage\.Cookies/i, "Magento"],
  [/prestashop/i, "PrestaShop"],
  [/opencart/i, "OpenCart"],
  [/weebly\.com/i, "Weebly"],
  [/jimdo\.com/i, "Jimdo"],
  [/carrd\.co/i, "Carrd"],
  [/framer\.com\/(?:s|images)|framerusercontent/i, "Framer"],
  [/notion\.so|notion-static/i, "Notion (site builder)"],
];

const ECOMMERCE_PATTERNS: [RegExp, string][] = [
  [/cdn\.shopify\.com|Shopify\.theme/i, "Shopify"],
  [/bigcommerce\.com/i, "BigCommerce"],
  [/magento|Mage\.Cookies/i, "Magento"],
  [/prestashop/i, "PrestaShop"],
  [/opencart/i, "OpenCart"],
  [/woocommerce/i, "WooCommerce"],
  [/squarespace-commerce/i, "Squarespace Commerce"],
  [/snipcart/i, "Snipcart"],
  [/ecwid/i, "Ecwid"],
];

const CSS_FRAMEWORK_PATTERNS: [RegExp, string][] = [
  [/tailwindcss|class="[^"]*\b(?:flex|grid)\b[^"]*\btext-\w+-\d{3}\b/i, "Tailwind CSS"],
  [/bootstrap(?:\.min)?\.css|class="[^"]*\bcontainer-fluid\b/i, "Bootstrap"],
  [/bulma(?:\.min)?\.css/i, "Bulma"],
  [/foundation(?:\.min)?\.css/i, "Foundation"],
  [/materializecss|materialize\.min\.css/i, "Materialize"],
  [/chakra-ui|css-\w{6,8}-\w+/i, "Chakra UI"],
  [/mui-\w+|@mui\//i, "MUI (Material UI)"],
  [/antd\.min\.css|ant-design/i, "Ant Design"],
];

const PAGE_BUILDER_PATTERNS: [RegExp, string][] = [
  [/elementor/i, "Elementor"],
  [/wp-content\/plugins\/divi|et_pb_/i, "Divi Builder"],
  [/fusion-builder|avada/i, "Avada / Fusion Builder"],
  [/beaver-builder|fl-builder/i, "Beaver Builder"],
  [/wpbakery|js_composer/i, "WPBakery Page Builder"],
];

const AB_TESTING_PATTERNS: [RegExp, string][] = [
  [/optimizely/i, "Optimizely"],
  [/vwo\.com|visualwebsiteoptimizer/i, "VWO"],
  [/googleoptimize\.com/i, "Google Optimize"],
  [/split\.io/i, "Split.io"],
  [/launchdarkly/i, "LaunchDarkly"],
];

const COOKIE_CONSENT_PATTERNS: [RegExp, string][] = [
  [/cookieyes/i, "CookieYes"],
  [/cookiebot/i, "Cookiebot"],
  [/onetrust/i, "OneTrust"],
  [/termly\.io/i, "Termly"],
  [/cookieconsent|cc-window|cookie-banner|cookie-consent/i, "Generic Cookie Consent"],
  [/usercentrics/i, "Usercentrics"],
  [/quantcast\.mgr\.consensu\.org|quantcast choice/i, "Quantcast Choice"],
  [/complianz|klaro|osano|iubenda|axeptio|tarteaucitron/i, "Consent Management Platform"],
];

const HOSTING_HEADER_PATTERNS: [RegExp, string][] = [
  [/^vercel$/i, "Vercel"],
  [/^cloudflare$/i, "Cloudflare"],
  [/^netlify$/i, "Netlify"],
  [/^amazons3$|^awselb/i, "AWS"],
  [/^github\.com$/i, "GitHub Pages"],
  [/^fastly$/i, "Fastly"],
];

const FRAMEWORK_PATTERNS: [RegExp, string][] = [
  [/__NEXT_DATA__|_next\/static/i, "Next.js"],
  [/data-reactroot|react-dom/i, "React"],
  [/ng-version=|angular/i, "Angular"],
  [/__NUXT__|_nuxt\//i, "Nuxt.js"],
  [/data-v-app|vue@/i, "Vue.js"],
  [/svelte-/i, "Svelte"],
  [/astro-island/i, "Astro"],
  [/data-remix-run|__remixManifest/i, "Remix"],
  [/gatsby-image|___gatsby/i, "Gatsby"],
  [/data-sveltekit/i, "SvelteKit"],
  [/qwik-city|q:container/i, "Qwik"],
  [/data-solid-hk|solid-js/i, "SolidJS"],
];

const CDN_PATTERNS: [RegExp, string][] = [
  [/cdn\.jsdelivr\.net/i, "jsDelivr"],
  [/cdnjs\.cloudflare\.com/i, "cdnjs"],
  [/unpkg\.com/i, "unpkg"],
  [/ajax\.googleapis\.com/i, "Google Hosted Libraries"],
  [/fastly\.net/i, "Fastly"],
  [/akamaized\.net/i, "Akamai"],
];

const DONATION_PATTERNS: [RegExp, string][] = [
  [/buymeacoffee\.com/i, "Buy Me a Coffee"],
  [/patreon\.com/i, "Patreon"],
  [/ko-fi\.com/i, "Ko-fi"],
  [/opencollective\.com/i, "Open Collective"],
  [/github\.com\/sponsors/i, "GitHub Sponsors"],
];

const PAYMENT_PATTERNS: [RegExp, string][] = [
  [/js\.stripe\.com|checkout\.stripe\.com/i, "Stripe"],
  [/paypal\.com\/sdk|paypalobjects\.com/i, "PayPal"],
  [/js\.paddle\.com/i, "Paddle"],
  [/checkout\.razorpay\.com/i, "Razorpay"],
  [/js\.lemonsqueezy\.com/i, "Lemon Squeezy"],
  [/gumroad\.com/i, "Gumroad"],
];

function matchAll(text: string, patterns: [RegExp, string][]): string[] {
  const found = new Set<string>();
  for (const [re, label] of patterns) {
    if (re.test(text)) found.add(label);
  }
  return Array.from(found);
}

/** Extracts combined class attributes across visible DOM elements (for Tailwind / utility-class inspection). */
function collectAllClassStrings(doc: ParsedHtmlDocument): string[] {
  const out: string[] = [];
  doc.$("[class]").each((_, el) => {
    const cls = doc.$(el).attr("class");
    if (cls) out.push(cls);
  });
  return out;
}

/** Valid ISO 639-1 two-letter primary language subtags for hreflang validation. */
const VALID_ISO_639_1 = new Set([
  "aa","ab","ae","af","ak","am","an","ar","as","av","ay","az","ba","be","bg","bh","bi","bm","bn","bo","br","bs",
  "ca","ce","ch","co","cr","cs","cu","cv","cy","da","de","dv","dz","ee","el","en","eo","es","et","eu","fa","ff",
  "fi","fj","fo","fr","fy","ga","gd","gl","gn","gu","gv","ha","he","hi","ho","hr","ht","hu","hy","hz","ia","id",
  "ie","ig","ii","ik","io","is","it","iu","ja","jv","ka","kg","ki","kj","kk","kl","km","kn","ko","kr","ks",
  "ku","kv","kw","ky","la","lb","lg","li","ln","lo","lt","lu","lv","mg","mh","mi","mk","ml","mn","mr","ms",
  "mt","my","na","nb","nd","ne","ng","nl","nn","no","nr","nv","ny","oc","oj","om","or","os","pa","pi","pl","ps",
  "pt","qu","rm","rn","ro","ru","rw","sa","sc","sd","se","sg","si","sk","sl","sm","sn","so","sq","sr",
  "ss","st","su","sv","sw","ta","te","tg","th","ti","tk","tl","tn","to","tr","ts","tt","tw","ty","ug","uk",
  "ur","uz","ve","vi","vo","wa","wo","xh","yi","yo","za","zh","zu",
]);

/** Valid ISO 3166-1 alpha-2 region subtags for hreflang validation (notably excludes non-ISO "UK" — GB is required). */
const VALID_ISO_3166_1_ALPHA2 = new Set([
  "AD","AE","AF","AG","AI","AL","AM","AO","AQ","AR","AS","AT","AU","AW","AX","AZ",
  "BA","BB","BD","BE","BF","BG","BH","BI","BJ","BL","BM","BN","BO","BQ","BR","BS","BT","BV","BW","BY","BZ",
  "CA","CC","CD","CF","CG","CH","CI","CK","CL","CM","CN","CO","CR","CU","CV","CW","CX","CY","CZ",
  "DE","DJ","DK","DM","DO","DZ","EC","EE","EG","EH","ER","ES","ET","FI","FJ","FK","FM","FO","FR",
  "GA","GB","GD","GE","GF","GG","GH","GI","GL","GM","GN","GP","GQ","GR","GS","GT","GU","GW","GY",
  "HK","HM","HN","HR","HT","HU","ID","IE","IL","IM","IN","IO","IQ","IR","IS","IT",
  "JE","JM","JO","JP","KE","KG","KH","KI","KM","KN","KP","KR","KW","KY","KZ",
  "LA","LB","LC","LI","LK","LR","LS","LT","LU","LV","LY","MA","MC","MD","ME","MF","MG","MH","MK","ML","MM","MN","MO","MP","MQ","MR","MS","MT","MU","MV","MW","MX","MY","MZ",
  "NA","NC","NE","NF","NG","NI","NL","NO","NP","NR","NU","NZ","OM","PA","PE","PF","PG","PH","PK","PL","PM","PN","PR","PS","PT","PW","PY",
  "QA","RE","RO","RS","RU","RW","SA","SB","SC","SD","SE","SG","SH","SI","SJ","SK","SL","SM","SN","SO","SR","SS","ST","SV","SX","SY","SZ",
  "TC","TD","TF","TG","TH","TJ","TK","TL","TM","TN","TO","TR","TT","TV","TW","TZ",
  "UA","UG","UM","US","UY","UZ","VA","VC","VE","VG","VI","VN","VU","WF","WS","YE","YT","ZA","ZM","ZW",
  "EU",
]);

/** Standard WAI-ARIA 1.1 / 1.2 attribute allowlist (prevents false positives on typos). */
const VALID_ARIA_ATTRS = new Set([
  "aria-activedescendant", "aria-atomic", "aria-autocomplete", "aria-braillelabel", "aria-brailleroledescription",
  "aria-busy", "aria-checked", "aria-colcount", "aria-colindex", "aria-colindextext", "aria-colspan",
  "aria-controls", "aria-current", "aria-describedby", "aria-description", "aria-details", "aria-disabled",
  "aria-dropeffect", "aria-errormessage", "aria-expanded", "aria-flowto", "aria-grabbed", "aria-haspopup",
  "aria-hidden", "aria-invalid", "aria-keyshortcuts", "aria-label", "aria-labelledby", "aria-level",
  "aria-live", "aria-modal", "aria-multiline", "aria-multiselectable", "aria-orientation", "aria-owns",
  "aria-placeholder", "aria-posinset", "aria-pressed", "aria-readonly", "aria-relevant", "aria-required",
  "aria-roledescription", "aria-rowcount", "aria-rowindex", "aria-rowindextext", "aria-rowspan", "aria-selected",
  "aria-setsize", "aria-sort", "aria-valuemax", "aria-valuemin", "aria-valuenow", "aria-valuetext",
]);

const TYPO_ARIA_MAP: Record<string, string> = {
  "aria-labeledby": "aria-labelledby",
  "aria-lablledby": "aria-labelledby",
  "aria-labelled-by": "aria-labelledby",
  "aria-labelledby": "aria-labelledby",
  "aria-describeby": "aria-describedby",
  "aria-described-by": "aria-describedby",
  "aria-role": "role",
  "aria-class": "class",
  "aria-id": "id",
  "aria-title": "title",
};

function isValidHreflangCode(raw: string): boolean {
  const code = raw.trim();
  if (!code) return false;
  if (code.toLowerCase() === "x-default") return true;
  // Disallow underscores (e.g. en_US is invalid in HTML hreflang; must be en-US)
  if (code.includes("_")) return false;
  const parts = code.split("-");
  const lang = parts[0].toLowerCase();
  if (!VALID_ISO_639_1.has(lang)) return false;
  if (parts.length === 1) return true;
  if (parts.length === 2) {
    // Either ISO 3166-1 alpha-2 region (US, GB, PK) or ISO 15924 4-letter script (Hans, Hant, Latn)
    return VALID_ISO_3166_1_ALPHA2.has(parts[1].toUpperCase()) || /^[A-Za-z]{4}$/.test(parts[1]);
  }
  if (parts.length === 3) {
    return /^[A-Za-z]{4}$/.test(parts[1]) && VALID_ISO_3166_1_ALPHA2.has(parts[2].toUpperCase());
  }
  return false;
}

function normalizeComparableUrl(raw: string, base: string): string | null {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${host}${path}${u.search}`;
  } catch {
    return null;
  }
}

export function extractDeepSignals(
  html: string,
  serverHeaderValue?: string | null,
  xRobotsTagValue?: string | null,
  baseUrl = "https://example.com/",
  responseMeta?: ResponseMetaInput
): DeepSignals {
  const doc = parseHtmlDocument(html, baseUrl);
  const { $, bodyCleanHtml, visibleBodyText, visibleBodyLower, effectiveBaseUrl } = doc;
  const hasRaw = (re: RegExp) => re.test(doc.normalizedHtml);

  /* ── Accessibility ───────────────────────────────────────── */
  const htmlLangAttr = ($("html").attr("lang") || "").trim();
  const htmlLangValue = htmlLangAttr ? htmlLangAttr : null;

  // Include input, select, textarea (excluding hidden/submit/button/reset/image).
  const formControls: Element[] = [];
  $("body")
    .find("input, select, textarea")
    .each((_, el) => {
      const tag = (el.tagName || "").toLowerCase();
      if (tag === "input") {
        const t = ($(el).attr("type") || "text").toLowerCase().trim();
        if (["hidden", "submit", "button", "reset", "image"].includes(t)) return;
      }
      formControls.push(el);
    });

  const labelForTargets = new Set<string>();
  $("label[for]").each((_, el) => {
    const target = ($(el).attr("for") || "").trim();
    if (target) labelForTargets.add(target);
  });

  // Build map of element IDs to visible text for aria-labelledby resolution.
  const idTextMap = new Map<string, string>();
  $("[id]").each((_, el) => {
    const id = ($(el).attr("id") || "").trim();
    if (id) idTextMap.set(id, $(el).text().trim());
  });

  const hasNonEmptyAriaLabelledBy = (el: Element): boolean => {
    const raw = ($(el).attr("aria-labelledby") || "").trim();
    if (!raw) return false;
    return raw
      .split(/\s+/)
      .filter(Boolean)
      .some((refId) => (idTextMap.get(refId) || "").length > 0);
  };

  let inputsWithoutLabel = 0;
  for (const el of formControls) {
    const id = ($(el).attr("id") || "").trim();
    const ariaLabel = ($(el).attr("aria-label") || "").trim();
    const title = ($(el).attr("title") || "").trim();
    const implicitlyWrapped = $(el).closest("label").length > 0;
    const explicitLabel = !!id && labelForTargets.has(id);
    const labelledBy = hasNonEmptyAriaLabelledBy(el);
    if (!implicitlyWrapped && !explicitLabel && !ariaLabel && !labelledBy && !title) {
      inputsWithoutLabel++;
    }
  }

  const buttonEls = $("body").find("button").toArray();
  let buttonsWithoutAccessibleName = 0;
  for (const el of buttonEls) {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    const ariaLabel = ($(el).attr("aria-label") || "").trim();
    const labelledBy = hasNonEmptyAriaLabelledBy(el);
    const title = ($(el).attr("title") || "").trim();
    const imgAlt = $(el).find("img[alt]").toArray().some((img) => (img.attribs.alt || "").trim().length > 0);
    const svgTitle = $(el).find("svg > title").toArray().some((t) => $(t).text().trim().length > 0);
    const svgAriaLabel = $(el).find("svg[aria-label]").toArray().some((s) => (s.attribs["aria-label"] || "").trim().length > 0);
    if (!text && !ariaLabel && !labelledBy && !title && !imgAlt && !svgTitle && !svgAriaLabel) {
      buttonsWithoutAccessibleName++;
    }
  }

  const linkEls = $("body").find("a[href]").toArray();
  let linksWithoutAccessibleName = 0;
  let genericLinkTextCount = 0;
  const genericLinkWords = /^(click here|here|read more|learn more|more|this link|link|click|more info|details)\.?$/i;
  for (const el of linkEls) {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    const ariaLabel = ($(el).attr("aria-label") || "").trim();
    const labelledBy = hasNonEmptyAriaLabelledBy(el);
    const title = ($(el).attr("title") || "").trim();
    const imgAlt = $(el).find("img[alt]").toArray().some((img) => (img.attribs.alt || "").trim().length > 0);
    const svgTitle = $(el).find("svg > title").toArray().some((t) => $(t).text().trim().length > 0);
    const svgAriaLabel = $(el).find("svg[aria-label]").toArray().some((s) => (s.attribs["aria-label"] || "").trim().length > 0);
    if (!text && !ariaLabel && !labelledBy && !title && !imgAlt && !svgTitle && !svgAriaLabel) {
      linksWithoutAccessibleName++;
    }
    if (text && !ariaLabel && genericLinkWords.test(text)) genericLinkTextCount++;
  }

  const genericAltWords = /^(image|photo|picture|img|banner|icon|graphic)\.?$/i;
  let imagesWithGenericAlt = 0;
  $("img[alt]").each((_, el) => {
    const v = ($(el).attr("alt") || "").trim();
    if (v && genericAltWords.test(v)) imagesWithGenericAlt++;
  });

  let iframesWithoutTitle = 0;
  $("iframe").each((_, el) => {
    const t = ($(el).attr("title") || "").trim();
    const ariaLabel = ($(el).attr("aria-label") || "").trim();
    if (!t && !ariaLabel) iframesWithoutTitle++;
  });

  let positiveTabindexCount = 0;
  $("[tabindex]").each((_, el) => {
    const n = Number(($(el).attr("tabindex") || "").trim());
    if (Number.isFinite(n) && n > 0) positiveTabindexCount++;
  });

  // Skip-link check: look at links in the opening portion of <body>.
  const openingLinks = $("body").find("a[href]").toArray().slice(0, 15);
  const hasSkipLink = openingLinks.some((el) => {
    const href = ($(el).attr("href") || "").trim();
    return /^#(main|content|skip|primary)/i.test(href);
  });

  const ariaHiddenOnBodyOrHtml =
    ($("html").attr("aria-hidden") || "").trim().toLowerCase() === "true" ||
    ($("body").attr("aria-hidden") || "").trim().toLowerCase() === "true";

  const externalStylesheetCount = doc.getAllLinkRels("stylesheet").length;

  // Focus outline check: inspect inline <style> rules targeting focusable elements
  // (not arbitrary decorative elements like `<div style="outline: none">`).
  const styleBlocks = $("style")
    .toArray()
    .map((el) => $(el).html() || "")
    .join("\n");
  const inlineStyleAttrs = $("[style]")
    .toArray()
    .map((el) => ({ tag: (el.tagName || "").toLowerCase(), style: $(el).attr("style") || "" }))
    .filter((x) => ["a", "button", "input", "select", "textarea"].includes(x.tag))
    .map((x) => x.style)
    .join("\n");

  const focusableRuleSuppresses =
    /(?:(?:^|[},])\s*(?:a|button|input|select|textarea|\[tabindex[^\]]*\]|\*)\s*(?::focus(?:-visible)?)?\s*\{[^}]*outline\s*:\s*(?:none|0)\b)|(?:^|[},])\s*[^}]*:focus(?:-visible)?\s*\{[^}]*outline\s*:\s*(?:none|0)\b/im.test(
      styleBlocks
    ) || /outline\s*:\s*(?:none|0)\b/i.test(inlineStyleAttrs);

  const hasFocusReplacement = /:focus(?:-visible|-within)?\s*\{[^}]*(?:box-shadow|border|outline\s*:\s*(?!none|0\b)|background|ring|text-decoration)/i.test(
    styleBlocks
  );
  const suppressesFocusOutlineWithoutReplacement = focusableRuleSuppresses && !hasFocusReplacement;

  // ── WCAG 2.2 Static DOM Quick-Wins ───────────────────────────
  const idFreq = new Map<string, number>();
  $("body [id]").each((_, el) => {
    if ($(el).closest("svg, noscript, template").length > 0) return;
    const id = ($(el).attr("id") || "").trim();
    if (!id) return;
    idFreq.set(id, (idFreq.get(id) || 0) + 1);
  });
  const duplicateIds = Array.from(idFreq.entries())
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  const a11yDuplicateIdCount = duplicateIds.length;

  const hasMainLandmark = $("main, [role='main']").length > 0;

  let emptyHeadingCount = 0;
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    if ($(el).closest("svg, noscript, template").length > 0) return;
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (text.length > 0) return;
    const hasImgAlt = $(el).find("img[alt]").toArray().some((img) => (img.attribs.alt || "").trim().length > 0);
    const hasSvgLabel =
      $(el).find("svg[aria-label]").toArray().some((s) => (s.attribs["aria-label"] || "").trim().length > 0) ||
      $(el).find("svg > title").toArray().some((t) => $(t).text().trim().length > 0);
    if (!hasImgAlt && !hasSvgLabel) {
      emptyHeadingCount++;
    }
  });

  let javascriptVoidLinkCount = 0;
  $("a[href]").each((_, el) => {
    const href = ($(el).attr("href") || "").trim().toLowerCase();
    if (/^javascript:(?:void\s*\(\s*0\s*\)|;+)?$/.test(href)) {
      javascriptVoidLinkCount++;
    }
  });

  const ariaTypoSet = new Set<string>();
  $("body *").each((_, el) => {
    if ($(el).closest("template").length > 0 || !el.attribs) return;
    for (const [rawKey, rawVal] of Object.entries(el.attribs)) {
      const attr = rawKey.toLowerCase();
      if (!attr.startsWith("aria-")) continue;
      const val = (rawVal || "").trim().toLowerCase();
      if (TYPO_ARIA_MAP[attr]) {
        ariaTypoSet.add(`${attr} (use ${TYPO_ARIA_MAP[attr]})`);
      } else if (!VALID_ARIA_ATTRS.has(attr)) {
        ariaTypoSet.add(attr);
      } else if ((attr === "aria-hidden" || attr === "aria-expanded" || attr === "aria-disabled" || attr === "aria-selected") && val && val !== "true" && val !== "false") {
        ariaTypoSet.add(`${attr}="${rawVal}" (must be "true" or "false")`);
      }
    }
  });
  const ariaTypoIssues = Array.from(ariaTypoSet);

  // WCAG 1.3.5 Identify Input Purpose: check login / email / address fields inside <form>
  let missingAutocompleteCount = 0;
  const missingAutocompleteFields: string[] = [];
  const identityFieldRe = /^(?:email|username|given-name|family-name|name|tel|street-address|address-line1|postal-code|cc-name|cc-number)$/i;
  $("form").each((_, form) => {
    $(form)
      .find("input")
      .each((_, input) => {
        const $in = $(input);
        const type = ($in.attr("type") || "text").toLowerCase().trim();
        if (["hidden", "submit", "button", "reset", "checkbox", "radio", "search"].includes(type)) return;
        const name = ($in.attr("name") || "").trim();
        const id = ($in.attr("id") || "").trim();
        const ac = ($in.attr("autocomplete") || "").trim();
        const isIdentityInput =
          type === "email" ||
          type === "password" ||
          (name && identityFieldRe.test(name)) ||
          (id && identityFieldRe.test(id));
        if (!isIdentityInput) return;
        if (!ac || ac.toLowerCase() === "off") {
          missingAutocompleteCount++;
          const label = name || id || type;
          if (missingAutocompleteFields.length < 8 && !missingAutocompleteFields.includes(label)) {
            missingAutocompleteFields.push(label);
          }
        }
      });
  });

  const accessibility: AccessibilitySignals = {
    htmlLangValue,
    totalFormInputs: formControls.length,
    inputsWithoutLabel,
    totalButtons: buttonEls.length,
    buttonsWithoutAccessibleName,
    totalLinks: linkEls.length,
    linksWithoutAccessibleName,
    genericLinkTextCount,
    hasSkipLink,
    positiveTabindexCount,
    ariaHiddenOnBodyOrHtml,
    imagesWithGenericAlt,
    iframesWithoutTitle,
    suppressesFocusOutlineWithoutReplacement,
    hasExternalStylesheets: externalStylesheetCount > 0,
    duplicateIdCount: a11yDuplicateIdCount,
    duplicateIds: duplicateIds.slice(0, 10),
    hasMainLandmark,
    emptyHeadingCount,
    javascriptVoidLinkCount,
    ariaTypoIssues: ariaTypoIssues.slice(0, 10),
    missingAutocompleteCount,
    missingAutocompleteFields,
  };

  /* ── Technical stack ─────────────────────────────────────── */
  const generator = doc.getMetaByName("generator");
  const generatorVersionMatch = generator ? generator.match(/(\d+(?:\.\d+){1,3})/) : null;

  // Scan script srcs, link hrefs, meta generator, and HTML for tech-stack signatures
  // (excluding HTML comments so commented-out boilerplate doesn't false-trigger).
  const htmlNoComments = stripHtmlComments(doc.normalizedHtml);
  const detectedCMS = matchAll(htmlNoComments, CMS_PATTERNS)[0] || null;
  let detectedCMSVersion: string | null = null;
  if (detectedCMS === "WordPress") {
    detectedCMSVersion =
      generatorVersionMatch?.[1] ||
      htmlNoComments.match(/wp-content\/themes\/[^"'?]+\?ver=([\d.]+)/i)?.[1] ||
      null;
  } else if (generator && detectedCMS && generator.toLowerCase().includes(detectedCMS.toLowerCase())) {
    detectedCMSVersion = generatorVersionMatch?.[1] || null;
  }

  const detectedFrameworks = matchAll(htmlNoComments, FRAMEWORK_PATTERNS);
  const detectedCssFrameworks = matchAll(htmlNoComments, CSS_FRAMEWORK_PATTERNS);
  const detectedEcommercePlatforms = matchAll(htmlNoComments, ECOMMERCE_PATTERNS);
  const detectedPageBuilders = matchAll(htmlNoComments, PAGE_BUILDER_PATTERNS);
  const detectedAbTestingTools = matchAll(htmlNoComments, AB_TESTING_PATTERNS);
  const detectedCookieConsentTools = matchAll(htmlNoComments, COOKIE_CONSENT_PATTERNS);

  let hostingProvider: string | null = null;
  if (serverHeaderValue) {
    for (const [re, label] of HOSTING_HEADER_PATTERNS) {
      if (re.test(serverHeaderValue.trim())) {
        hostingProvider = label;
        break;
      }
    }
  }
  if (!hostingProvider) {
    if (/\.vercel\.app|_vercel\//i.test(htmlNoComments)) hostingProvider = "Vercel";
    else if (/netlify\.app|__netlify/i.test(htmlNoComments)) hostingProvider = "Netlify";
    else if (/\.pages\.dev\b/i.test(htmlNoComments)) hostingProvider = "Cloudflare Pages";
  }

  let corroboratingSignals = 0;
  if (detectedCMS) corroboratingSignals++;
  if (generator) corroboratingSignals++;
  if (detectedCMSVersion) corroboratingSignals++;
  if (detectedFrameworks.length && detectedCMS) corroboratingSignals++;
  const confidence: TechStackSignals["confidence"] =
    corroboratingSignals >= 2 ? "high" : corroboratingSignals === 1 ? "medium" : "low";

  const detectedAnalytics = matchAll(htmlNoComments, ANALYTICS_PATTERNS);

  const techStack: TechStackSignals = {
    generator,
    generatorVersion: generatorVersionMatch ? generatorVersionMatch[1] : null,
    detectedCMS,
    detectedCMSVersion,
    detectedFrameworks,
    detectedCssFrameworks,
    detectedEcommercePlatforms,
    detectedPageBuilders,
    detectedAnalytics,
    detectedTagManagers: matchAll(htmlNoComments, TAG_MANAGER_PATTERNS),
    detectedAbTestingTools,
    detectedCookieConsentTools,
    jqueryDetected: /jquery(?:[.-]\d[\w.]*)?\.js/i.test(htmlNoComments) || /jQuery\s*\(/i.test(htmlNoComments),
    detectedCDNs: matchAll(htmlNoComments, CDN_PATTERNS),
    hostingProvider,
    confidence,
  };

  /* ── HTML structure (DOM-based, excludes <script>/<style>/<svg> false hits) ── */
  const idCounts = new Map<string, number>();
  $("[id]").each((_, el) => {
    const id = ($(el).attr("id") || "").trim();
    if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
  });
  const duplicateIdCount = Array.from(idCounts.values()).filter((c) => c > 1).length;

  // Count elements in body without scripts, styles, and HTML comments.
  const bodyScope = ($("body").length ? $("body") : $.root()) as cheerio.Cheerio<Element>;
  let divCount = 0;
  let totalElementCount = 0;
  let semanticTagCount = 0;
  const semanticTags = new Set(["header", "nav", "main", "footer", "article", "section", "aside", "figure"]);
  const deprecatedTagsFound = new Set<string>();
  const deprecatedTags = new Set(["center", "font", "marquee", "blink", "big", "strike", "acronym"]);

  bodyScope.find("*").each((_, el) => {
    const tag = (el.tagName || "").toLowerCase();
    if (!tag || tag === "script" || tag === "style" || tag === "noscript") return;
    // Skip elements inside <svg> so SVG elements aren't counted in HTML div/tag ratios.
    if ($(el).closest("svg").length > 0) return;
    totalElementCount++;
    if (tag === "div") divCount++;
    if (semanticTags.has(tag)) semanticTagCount++;
    if (deprecatedTags.has(tag)) deprecatedTagsFound.add(tag);
  });
  totalElementCount = Math.max(1, totalElementCount);

  // Count duplicate <title> ONLY inside <head> (never <svg><title>!) and exclude <noscript>.
  const headTitles = $("head").find("title").toArray().filter((t) => $(t).closest("svg, noscript").length === 0);
  const duplicateTitleTagCount = Math.max(0, headTitles.length - 1);

  // Count duplicate <link rel="canonical"> (cheerio handles reversed & unquoted attrs!).
  let canonicalLinkCount = 0;
  $("link[rel]").each((_, el) => {
    const rel = ($(el).attr("rel") || "").trim().toLowerCase().split(/\s+/);
    if (rel.includes("canonical")) canonicalLinkCount++;
  });
  const duplicateCanonicalTagCount = Math.max(0, canonicalLinkCount - 1);

  const htmlStructure: HtmlStructureSignals = {
    hasHeaderTag: bodyScope.find("header").toArray().some((el) => $(el).closest("svg").length === 0),
    hasNavTag: bodyScope.find("nav").toArray().some((el) => $(el).closest("svg").length === 0),
    hasMainTag: bodyScope.find("main").toArray().some((el) => $(el).closest("svg").length === 0),
    hasFooterTag: bodyScope.find("footer").toArray().some((el) => $(el).closest("svg").length === 0),
    hasArticleOrSection: bodyScope
      .find("article, section")
      .toArray()
      .some((el) => $(el).closest("svg").length === 0),
    semanticTagCount,
    divCount,
    totalElementCount,
    divRatio: Math.round((divCount / totalElementCount) * 100) / 100,
    totalIdCount: idCounts.size,
    duplicateIdCount,
    deprecatedTagsUsed: Array.from(deprecatedTagsFound),
    commentCount: doc.realComments.length,
    duplicateTitleTagCount,
    duplicateCanonicalTagCount,
  };

  /* ── Third-party scripts ─────────────────────────────────── */
  const scriptSrcs = $("script[src]")
    .toArray()
    .map((el) => ($(el).attr("src") || "").trim())
    .filter(Boolean);
  const externalScriptDomains = Array.from(
    new Set(
      scriptSrcs
        .filter((src) => /^https?:\/\//i.test(src) || src.startsWith("//"))
        .map((src) => {
          try {
            return new URL(src.startsWith("//") ? "https:" + src : src).hostname;
          } catch {
            return null;
          }
        })
        .filter((h): h is string => !!h)
    )
  );

  const thirdPartyScripts: ThirdPartyScriptSignals = {
    externalScriptDomains,
    analyticsScripts: detectedAnalytics,
    adScripts: matchAll(htmlNoComments, AD_NETWORK_PATTERNS),
    chatWidgetScripts: matchAll(htmlNoComments, CHAT_WIDGET_PATTERNS),
    fontScripts: matchAll(htmlNoComments, FONT_PATTERNS),
    tagManagerScripts: matchAll(htmlNoComments, TAG_MANAGER_PATTERNS),
    otherThirdPartyScripts: externalScriptDomains.filter(
      (d) =>
        !ANALYTICS_PATTERNS.some(([re]) => re.test(d)) &&
        !AD_NETWORK_PATTERNS.some(([re]) => re.test(d)) &&
        !CHAT_WIDGET_PATTERNS.some(([re]) => re.test(d)) &&
        !FONT_PATTERNS.some(([re]) => re.test(d)) &&
        !TAG_MANAGER_PATTERNS.some(([re]) => re.test(d)) &&
        !CDN_PATTERNS.some(([re]) => re.test(d))
    ),
    totalExternalScripts: externalScriptDomains.length,
  };

  /* ── Social metadata (cheerio — immune to reversed/unquoted attrs) ── */
  const socialMeta: SocialMetaSignals = {
    ogType: doc.getMetaByProperty("og:type"),
    ogUrl: doc.getMetaByProperty("og:url"),
    ogSiteName: doc.getMetaByProperty("og:site_name"),
    ogImageUrl: doc.getMetaByProperty("og:image"),
    twitterCard: doc.getMetaByName("twitter:card"),
    twitterSite: doc.getMetaByName("twitter:site"),
    twitterCreator: doc.getMetaByName("twitter:creator"),
    twitterImageUrl: doc.getMetaByName("twitter:image") || doc.getMetaByProperty("twitter:image"),
    facebookAppId: !!doc.getMetaByProperty("fb:app_id"),
  };

  /* ── Monetization (visible DOM text & real <a href> — never <script>) ── */
  const anchorHrefs = $("body")
    .find("a[href]")
    .toArray()
    .map((el) => ($(el).attr("href") || "").trim())
    .filter(Boolean);
  const affiliateLinkCount = anchorHrefs.filter(
    (h) =>
      /[?&](tag|ref|affiliate|aff_id|utm_source=affiliate)=/i.test(h) ||
      /amzn\.to|shareasale|cj\.com|impact\.com|partnerize/i.test(h)
  ).length;

  // Pricing signals: check visible nav/link/pricing context or real billing patterns,
  // NOT a passing word "price" in a blog paragraph or inside <script>.
  const hasPricingLink = anchorHrefs.some((h) => /(^|\/)(pricing|plans|buy|subscribe)(\/|$|\?|#)/i.test(h));
  const hasPricingSchema = hasRaw(/"@type"\s*:\s*"Offer"/i);
  const hasBillingPriceCopy =
    /(?:[$€£]\s*\d+|\b\d+\s*(?:USD|EUR|GBP)\b)/i.test(visibleBodyText) &&
    /(?:\/(?:mo|month|yr|year|user|seat)\b|per\s+(?:month|seat|year)|\bpricing\b|\bplans?\b)/i.test(visibleBodyText);
  const hasPricingHeading = $("h1, h2, h3, nav a, button")
    .toArray()
    .some((el) => /\b(pricing|pricing plans|our plans|choose a plan)\b/i.test($(el).text()));

  const hasCartElement =
    $("[class*='cart' i], [id*='cart' i], a[href*='/cart'], a[href*='/checkout'], button[name*='cart' i]").length > 0;
  const hasCartCopy = /\b(add to cart|shopping cart|proceed to checkout|view cart)\b/i.test(visibleBodyText);

  const monetization: MonetizationSignals = {
    adSenseDetected: /pagead2\.googlesyndication\.com|adsbygoogle/i.test(htmlNoComments),
    otherAdNetworksDetected: matchAll(htmlNoComments, AD_NETWORK_PATTERNS).filter((n) => n !== "Google AdSense"),
    affiliateLinkCount,
    donationPlatformsDetected: matchAll(htmlNoComments, DONATION_PATTERNS),
    paymentProcessorsDetected: matchAll(htmlNoComments, PAYMENT_PATTERNS),
    hasPricingSignals: hasPricingLink || hasPricingSchema || hasBillingPriceCopy || hasPricingHeading,
    hasCartOrCheckoutSignals: hasCartElement || hasCartCopy,
  };

  /* ── Structured data (JSON-LD, incl. subtypes & nested objects) ── */
  const ldBlocks: string[] = [];
  $("script[type]").each((_, el) => {
    const typeVal = ($(el).attr("type") || "").trim().toLowerCase();
    if (typeVal.startsWith("application/ld+json")) {
      ldBlocks.push($(el).html() || "");
    }
  });

  const types: string[] = [];
  let parseErrorCount = 0;
  const missingRequiredFieldsByType: Record<string, string[]> = {};

  const ARTICLE_SUBTYPES = new Set(["Article", "NewsArticle", "BlogPosting", "TechArticle", "Report", "ScholarlyArticle", "LiveBlogPosting"]);
  const LOCAL_BUSINESS_SUBTYPES = new Set([
    "LocalBusiness", "Restaurant", "Store", "ProfessionalService", "MedicalBusiness",
    "LegalService", "FinancialService", "Hotel", "LodgingBusiness", "FoodEstablishment",
    "AutoRepair", "HomeAndConstructionBusiness", "HealthAndBeautyBusiness",
    "SportsActivityLocation", "TravelAgency", "Dentist", "Physician", "Plumber",
  ]);

  const requiredFieldsForType = (t: string): string[] | null => {
    if (t === "Organization" || t === "Corporation" || t === "NGO") return ["name", "url", "logo"];
    if (t === "Product") return ["name", "image", "offers"];
    if (ARTICLE_SUBTYPES.has(t)) return ["headline", "author", "datePublished"];
    if (t === "BreadcrumbList") return ["itemListElement"];
    if (t === "FAQPage") return ["mainEntity"];
    if (LOCAL_BUSINESS_SUBTYPES.has(t)) return ["name", "address", "telephone"];
    if (t === "WebSite") return ["name", "url"];
    if (t === "SoftwareApplication") return ["name", "applicationCategory", "offers"];
    if (t === "Review") return ["author", "reviewRating"];
    return null;
  };

  const isNonEmptySchemaValue = (v: unknown): boolean => {
    if (v === null || v === undefined) return false;
    if (typeof v === "string") return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "object") return Object.keys(v as Record<string, unknown>).length > 0;
    return true;
  };

  let hasNestedAuthorOrFounder = false;
  const walkNode = (node: unknown, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 12) return;
    if (Array.isArray(node)) {
      for (const item of node) walkNode(item, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    const rawType = obj["@type"];
    const typeList = Array.isArray(rawType) ? rawType : rawType ? [rawType] : [];
    for (const t of typeList) {
      if (typeof t !== "string") continue;
      types.push(t);
      const required = requiredFieldsForType(t);
      if (required) {
        const missing = required.filter((f) => {
          // For Product / SoftwareApplication, Google Rich Results accepts offers OR aggregateRating/review.
          if ((t === "Product" || t === "SoftwareApplication") && f === "offers") {
            return !isNonEmptySchemaValue(obj.offers) && !isNonEmptySchemaValue(obj.aggregateRating) && !isNonEmptySchemaValue(obj.review);
          }
          return !isNonEmptySchemaValue(obj[f]);
        });
        if (missing.length > 0) {
          missingRequiredFieldsByType[t] = Array.from(new Set([...(missingRequiredFieldsByType[t] || []), ...missing]));
        }
      }
    }
    if (isNonEmptySchemaValue(obj.author) || isNonEmptySchemaValue(obj.founder) || isNonEmptySchemaValue(obj.publisher)) {
      hasNestedAuthorOrFounder = true;
    }
    // Recurse into ALL nested objects and arrays (@graph, mainEntity, publisher, author, itemListElement, etc.)
    for (const [k, v] of Object.entries(obj)) {
      if (k === "@context") continue;
      if (v && typeof v === "object") walkNode(v, depth + 1);
    }
  };

  for (const raw of ldBlocks) {
    try {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const parsed = JSON.parse(cleaned);
      walkNode(parsed);
    } catch {
      parseErrorCount++;
    }
  }

  const rawLdText = ldBlocks.join("\n");
  const uniqueTypes = Array.from(new Set(types));
  const hasOrganization = uniqueTypes.some((t) => t === "Organization" || t === "Corporation" || t === "NGO");
  const hasArticle = uniqueTypes.some((t) => ARTICLE_SUBTYPES.has(t));
  const hasLocalBusiness = uniqueTypes.some((t) => LOCAL_BUSINESS_SUBTYPES.has(t));
  const hasPerson = uniqueTypes.includes("Person");

  const structuredData: StructuredDataSignals = {
    blockCount: ldBlocks.length,
    parseErrorCount,
    types: uniqueTypes,
    hasOrganization,
    // Person schema or Article/BlogPosting/LocalBusiness with author/founder/publisher
    // is a valid named author/entity signal for personal blogs and editorial sites.
    hasAuthorEntitySchema: hasOrganization || hasPerson || hasLocalBusiness || (hasArticle && hasNestedAuthorOrFounder),
    hasBreadcrumb: uniqueTypes.includes("BreadcrumbList"),
    hasProduct: uniqueTypes.includes("Product"),
    hasArticle,
    hasFaqPage: uniqueTypes.includes("FAQPage"),
    hasHowTo: uniqueTypes.includes("HowTo"),
    hasSpeakable: /"speakable"\s*:/.test(rawLdText),
    hasLocalBusiness,
    hasWebSite: uniqueTypes.includes("WebSite"),
    hasReview: uniqueTypes.includes("Review") || uniqueTypes.includes("AggregateRating"),
    missingRequiredFieldsByType,
  };

  /* ── Answer readiness (AEO) ───────────────────────────────── */
  const questionMarkRe = /[?？؟]\s*$/;
  const h2h3Texts = $("body")
    .find("h2, h3")
    .toArray()
    .filter((el) => $(el).closest("header, nav, footer").length === 0 && $(el).closest("svg").length === 0)
    .map((el) => $(el).text().replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const questionHeadings = h2h3Texts.filter((t) => questionMarkRe.test(t) && t.length > 5);

  // "Direct-answer lead": find the first content heading inside <main>/<article>
  // (or <body> excluding <header>/<nav>/<footer>) so a logo <h1> in <header> does
  // not falsely hide an article's direct-answer lead! Accepts <p>, lead <div>,
  // or opening text container right after the heading.
  let hasDirectAnswerLead = false;
  const mainRoot = $("main").first().length ? $("main").first() : $("article").first().length ? $("article").first() : $("body");
  const contentHeadings = mainRoot
    .find("h1, h2")
    .toArray()
    .filter((el) => $(el).closest("header, nav, footer, svg").length === 0);
  if (contentHeadings.length > 0) {
    const firstH = contentHeadings[0];
    let sibling = $(firstH).next();
    // If heading is wrapped in a hero/title div, also check the parent's next sibling.
    if (sibling.length === 0 && $(firstH).parent().length && !$(firstH).parent().is("main, article, body")) {
      sibling = $(firstH).parent().next();
    }
    for (let i = 0; i < 3 && sibling.length > 0; i++) {
      const tag = (sibling.get(0)?.tagName || "").toLowerCase();
      if (/^h[1-6]$/.test(tag)) break;
      const text = sibling.clone().find("script, style").remove().end().text().replace(/\s+/g, " ").trim();
      if (text.length >= 40 && text.length <= 320) {
        hasDirectAnswerLead = true;
        break;
      }
      sibling = sibling.next();
    }
  }

  const answerReadiness: AnswerReadinessSignals = {
    questionHeadingCount: questionHeadings.length,
    questionHeadingSamples: questionHeadings.slice(0, 3),
    hasDirectAnswerLead,
  };

  /* ── Images ───────────────────────────────────────────────── */
  const imgEls = $("img").toArray();
  const missingDimensions = imgEls.filter((el) => {
    const w = ($(el).attr("width") || "").trim();
    const h = ($(el).attr("height") || "").trim();
    const hasAspectInStyle = /aspect-ratio\s*:/i.test($(el).attr("style") || "") || /aspect-\[/i.test($(el).attr("class") || "");
    return (!w || !h) && !hasAspectInStyle;
  }).length;
  const modernFormatCount = imgEls.filter((el) => {
    const src = $(el).attr("src") || "";
    const srcset = $(el).attr("srcset") || "";
    return /\.(webp|avif)(\?|["'\s,]|$)/i.test(src) || /\.(webp|avif)(\?|["'\s,]|$)/i.test(srcset) || /fm=(webp|avif)|format=(webp|avif)/i.test(src);
  }).length;
  const legacyFormatCount = imgEls.filter((el) => /\.(jpe?g|png|gif|bmp)(\?|["']|$)/i.test($(el).attr("src") || "")).length;
  const lazyLoadedCount = imgEls.filter((el) => ($(el).attr("loading") || "").trim().toLowerCase() === "lazy").length;
  const srcsetUsageCount = imgEls.filter((el) => !!($(el).attr("srcset") || "").trim()).length;
  const dataUriCount = imgEls.filter((el) => /^\s*data:image/i.test($(el).attr("src") || "")).length;

  const images: ImageOptimizationSignals = {
    total: imgEls.length,
    missingDimensions,
    modernFormatCount,
    legacyFormatCount,
    lazyLoadedCount,
    srcsetUsageCount,
    dataUriCount,
  };

  /* ── Mobile responsiveness ───────────────────────────────── */
  const viewportContent = doc.getMetaByName("viewport");
  const inlineStyleBlocks = styleBlocks;
  const mediaQueryCount = (inlineStyleBlocks.match(/@media[^{]+\{/gi) || []).length;
  const allClasses = collectAllClassStrings(doc);
  const responsiveClassHintCount = allClasses.filter((cls) =>
    /\b(?:sm|md|lg|xl|2xl):[a-z-]|\b(?:col-(?:sm|md|lg|xl)-\d|is-mobile|is-tablet|is-desktop)\b/i.test(cls)
  ).length;
  const hasContainerQueriesOrFluidCss =
    /@container\b|clamp\s*\(|minmax\s*\(/i.test(inlineStyleBlocks) ||
    allClasses.some((cls) => /\b(?:@container|container-type|max-w-(?:xs|sm|md|lg|xl|2xl|full)|w-full|grid-cols-)\b/i.test(cls));
  const appleTouchLinks = doc.getAllLinkRels("apple-touch-icon");
  const touchIconSizes = appleTouchLinks.map((l) => l.sizes).filter((s): s is string => !!s);
  const hasMaskIcon = doc.getAllLinkRels("mask-icon").length > 0;

  // Proper pinch-to-zoom parser: catches user-scalable=no, user-scalable=0,
  // maximum-scale=1, maximum-scale=1.0, maximum-scale=1.000, etc.
  const isZoomDisabled = (vp: string | null): boolean => {
    if (!vp) return false;
    const parts = vp.split(/[,;]/).map((p) => p.trim().toLowerCase()).filter(Boolean);
    for (const part of parts) {
      const [k, rawV] = part.split("=").map((s) => s.trim());
      if (k === "user-scalable" && (rawV === "no" || rawV === "0" || rawV === "false")) return true;
      if (k === "maximum-scale" && rawV !== undefined) {
        const num = Number(rawV);
        if (Number.isFinite(num) && num <= 1.01) return true;
      }
    }
    return false;
  };

  const mobile: MobileSignals = {
    viewportContent,
    viewportHasWidthDevice: !!viewportContent && /width\s*=\s*device-width/i.test(viewportContent),
    viewportAllowsUserScaling: !isZoomDisabled(viewportContent),
    mediaQueryCount,
    responsiveClassHintCount,
    hasExternalStylesheets: externalStylesheetCount > 0,
    hasContainerQueriesOrFluidCss,
    appleTouchIconCount: appleTouchLinks.length,
    hasMaskIcon,
    touchIconSizes,
  };

  /* ── AI-generated / "vibe-coded" pattern signals ─────────────────
     Scoped carefully to visible text & real style/class signals so
     hand-crafted sites don't trigger false positives, while Tailwind
     utility-class AI-built apps ARE detected. */
  const BUZZWORDS = [
    "revolutionize", "supercharge", "next-gen", "next gen", "game-changer",
    "game changer", "unlock your potential", "cutting-edge", "seamlessly",
    "unleash", "elevate your", "empower your", "transform your business",
    "state-of-the-art", "world-class", "best-in-class",
  ];
  const buzzwordsFound = BUZZWORDS.filter((b) => visibleBodyLower.includes(b));

  // Actual emoji Unicode blocks — excludes standard typographic symbols
  // (✓, ★, →, ♥, ✕, •) in \u2600-\u27BF!
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}]/gu;
  const headingAndButtonTexts = $("body")
    .find("h1, h2, h3, button, a[role='button']")
    .toArray()
    .map((el) => $(el).text());
  const emojiInHeadingOrButtonCount = headingAndButtonTexts.reduce(
    (sum, t) => sum + (t.match(emojiRe) || []).length,
    0
  );

  // Include inline `style=""` attributes alongside `<style>` blocks and Tailwind classes.
  const inlineStylesAll = $("[style]")
    .toArray()
    .map((el) => $(el).attr("style") || "")
    .join("\n");
  const combinedCss = `${inlineStyleBlocks}\n${inlineStylesAll}`;
  const combinedClasses = allClasses.join(" ");

  const gradientDeclarationCount =
    (combinedCss.match(/(?:linear-gradient|radial-gradient|conic-gradient)\s*\(/gi) || []).length +
    (combinedClasses.match(/\bbg-gradient-to-[a-z]{1,2}\b/gi) || []).length;

  // Strict purple/violet/indigo → blue/cyan hue matching (never neutral gray hex like #9ca3af → #1f2937!).
  const PURPLE_HUE = String.raw`(?:purple|violet|indigo|#6d28d9|#7c3aed|#8b5cf6|#6366f1|#4f46e5|#a855f7|#9333ea|#7e22ce|#5b21b6|#4338ca|rgb\(\s*1[0-6]\d\s*,\s*[0-9]\d?\s*,\s*2[0-5]\d\s*\)|hsl\(\s*2[5-8]\d\s*,)`;
  const BLUE_HUE = String.raw`(?:blue|cyan|#2563eb|#3b82f6|#0ea5e9|#06b6d4|#1d4ed8|#0284c7|#1e40af|#0369a1|rgb\(\s*[0-5]\d?\s*,\s*[1-8]\d\s*,\s*2[0-5]\d\s*\)|hsl\(\s*(?:19\d|20\d|21\d|22\d)\s*,)`;
  const cssPurpleBlueRe = new RegExp(`linear-gradient\\([^)]*${PURPLE_HUE}[^)]*${BLUE_HUE}[^)]*\\)`, "gi");
  const twPurpleBlueRe = /\bfrom-(?:purple|violet|indigo)-\d{2,3}\b[^"']*\bto-(?:blue|cyan|sky)-\d{2,3}\b|\bfrom-(?:purple|violet|indigo)-\d{2,3}\b[^"']*\bvia-(?:blue|cyan|sky)-\d{2,3}\b/gi;
  const purpleBlueGradientHints =
    (combinedCss.match(cssPurpleBlueRe) || []).length +
    allClasses.filter((cls) => twPurpleBlueRe.test(cls)).length;

  const gradientTextHints =
    (combinedCss.match(/(?:-webkit-)?background-clip\s*:\s*text/gi) || []).length +
    (/\bbg-clip-text\b[^"']*\btext-transparent\b/.test(combinedClasses) ? 1 : 0);

  const glassmorphismHints =
    (combinedCss.match(/backdrop-filter\s*:\s*blur/gi) || []).length +
    (combinedClasses.match(/\bbackdrop-blur(?:-\w+)?\b/gi) || []).length;

  const bodyLowerClean = bodyCleanHtml.toLowerCase();
  const grainyTextureHints =
    (bodyLowerClean.match(/noise\.png|grain\.png|texture-overlay|feturbulence/gi) || []).length;

  const largeRadiusHints =
    [...combinedCss.matchAll(/border-radius\s*:\s*(\d+(?:\.\d+)?)px/gi)].filter(
      (m) => Number(m[1]) >= 24 && Number(m[1]) <= 32
    ).length + (combinedClasses.match(/\brounded-(?:3xl|\[2[4-9]px\]|\[3[0-2]px\])\b/gi) || []).length;

  // Require explicit scroll-fade animation patterns — plain `IntersectionObserver`
  // is standard for lazy-loading and scrollspy, not a vibe-coded tell by itself.
  const scrollFadeInAnimationHints =
    (htmlNoComments.match(/\bdata-aos=|\banimate-on-scroll\b|\bscroll-reveal\b|\bdata-scroll-reveal\b|\bfade-in-up\b/gi) || []).length;

  const cursorGlowOrParticleHints =
    (htmlNoComments.match(/mousemove.*glow|cursor-glow|particle(?:s)?\.js|tsparticles/gi) || []).length;

  const hoverOpacityFadeHints =
    (inlineStyleBlocks.match(/:hover\s*\{[^}]*opacity\s*:\s*0?\.[0-7]\b/gi) || []).length +
    (combinedClasses.match(/\bhover:opacity-[1-7]0\b/gi) || []).length;

  // Pill badge directly above <h1> (both CSS classes and Tailwind utility classes).
  let pillBadgeAboveHeadingHints = 0;
  const h1Els = $("body").find("h1").toArray();
  for (const h1 of h1Els) {
    const prev = $(h1).prev();
    if (prev.length > 0 && !prev.is("script, style, nav, header")) {
      const cls = prev.attr("class") || "";
      const text = prev.text().trim();
      if (text.length > 0 && text.length <= 80 && /\b(?:rounded-full|pill|badge)\b/i.test(cls)) {
        pillBadgeAboveHeadingHints++;
      }
    }
  }

  // Repeated feature-card icon rows: exclude <footer> and <nav> (social/payment icons!),
  // and exclude short inline navigation buttons.
  let genericIconRowHints = 0;
  const iconContainers = $("main, section, article, div, ul").toArray().filter(
    (el) => $(el).closest("footer, nav, header").length === 0
  );
  for (const el of iconContainers) {
    if ($(el).children().length >= 3) {
      let iconChildRun = 0;
      for (const child of $(el).children().toArray()) {
        const hasIcon = $(child).find("svg, i[class*='fa'], i[class*='bi'], i[class*='icon']").length > 0;
        if (hasIcon) {
          iconChildRun++;
          if (iconChildRun === 3) {
            genericIconRowHints++;
            break;
          }
        } else {
          iconChildRun = 0;
        }
      }
    }
  }

  // Font families from CSS + Google Fonts links + Tailwind arbitrary font classes
  const fontFamilies = new Set<string>();
  for (const m of inlineStyleBlocks.matchAll(/font-family\s*:\s*([^;]+);/gi)) {
    const first = m[1].split(",")[0].replace(/["']/g, "").trim().toLowerCase();
    if (first) fontFamilies.add(first);
  }
  for (const m of allClasses.join(" ").matchAll(/font-\[['"]?([^'"\[\]]+)['"]?\]/gi)) {
    fontFamilies.add(m[1].trim().toLowerCase());
  }
  let googleFontsOnlyInter = false;
  const googleFontLinks = $("link[href*='fonts.googleapis.com']").toArray().map((el) => $(el).attr("href") || "");
  if (googleFontLinks.length > 0) {
    const familiesInLinks: string[] = [];
    for (const href of googleFontLinks) {
      for (const m of href.matchAll(/family=([^&:]+)/gi)) {
        familiesInLinks.push(decodeURIComponent(m[1]).replace(/\+/g, " ").trim().toLowerCase());
      }
    }
    for (const f of familiesInLinks) fontFamilies.add(f);
    if (familiesInLinks.length === 1 && familiesInLinks[0] === "inter") {
      googleFontsOnlyInter = true;
    }
  }
  const distinctFontFamilyCount = fontFamilies.size;
  const interFontOnlyHint =
    googleFontsOnlyInter || (fontFamilies.size === 1 && (fontFamilies.has("inter") || fontFamilies.has("__inter_") || Array.from(fontFamilies).some((f) => f.startsWith("__inter"))));
  const spaceGroteskInstrumentSerifPairHint =
    (fontFamilies.has("space grotesk") || fontFamilies.has("__space_grotesk_")) &&
    (fontFamilies.has("instrument serif") || fontFamilies.has("__instrument_serif_"));

  // Count em dashes ONLY in visible body text (never in JSON-LD, script code, or meta tags!).
  const emDashCount = (visibleBodyText.match(/—/g) || []).length;
  // Match lorem ipsum ONLY in visible text (never inside JS/CSS libraries).
  const loremIpsumHint = /lorem\s+ipsum\s+dolor\s+sit\s+amet/i.test(visibleBodyText) || /\blorem ipsum\b/i.test(visibleBodyText);

  // Weighted specificity-aware signal count (each strong signal contributes 1.5–2,
  // mild signals contribute 0.5–1, so 3 ordinary CSS conventions don't trigger critical!).
  const totalSignalCount =
    (purpleBlueGradientHints > 0 ? 2 : 0) +
    (gradientTextHints > 0 ? 1.5 : 0) +
    (glassmorphismHints > 0 ? 1 : 0) +
    (emojiInHeadingOrButtonCount > 0 ? 1.5 : 0) +
    (pillBadgeAboveHeadingHints > 0 ? 1.5 : 0) +
    (genericIconRowHints > 0 ? 1 : 0) +
    (scrollFadeInAnimationHints > 0 ? 1 : 0) +
    (cursorGlowOrParticleHints > 0 ? 2 : 0) +
    (hoverOpacityFadeHints > 0 ? 1 : 0) +
    (grainyTextureHints > 0 ? 1.5 : 0) +
    (largeRadiusHints >= 2 ? 1 : largeRadiusHints === 1 ? 0.5 : 0) +
    (interFontOnlyHint ? 0.5 : 0) +
    (spaceGroteskInstrumentSerifPairHint ? 2 : 0) +
    (emDashCount >= 5 ? 1.5 : emDashCount >= 3 ? 0.5 : 0) +
    (buzzwordsFound.length >= 2 ? 1.5 : buzzwordsFound.length === 1 ? 0.5 : 0) +
    (loremIpsumHint ? 3 : 0);

  const vibeCoded: VibeCodedSignals = {
    purpleBlueGradientHints,
    gradientDeclarationCount,
    gradientTextHints,
    glassmorphismHints,
    emojiInHeadingOrButtonCount,
    pillBadgeAboveHeadingHints,
    genericIconRowHints,
    scrollFadeInAnimationHints,
    cursorGlowOrParticleHints,
    hoverOpacityFadeHints,
    grainyTextureHints,
    largeRadiusHints,
    interFontOnlyHint,
    spaceGroteskInstrumentSerifPairHint,
    emDashCount,
    buzzwordCount: buzzwordsFound.length,
    buzzwordsFound,
    loremIpsumHint,
    distinctFontFamilyCount,
    totalSignalCount: Math.round(totalSignalCount * 10) / 10,
  };

  /* ── Subresource Integrity (SRI) on cross-origin assets ─────────── */
  const scriptElsForSri = $("script[src]").toArray();
  const crossOriginScripts = scriptElsForSri.filter((el) => {
    const src = ($(el).attr("src") || "").trim();
    return /^https?:\/\//i.test(src) || src.startsWith("//");
  });
  const crossOriginScriptsMissingIntegrity = crossOriginScripts.filter((el) => !($(el).attr("integrity") || "").trim()).length;

  const stylesheetElsForSri = $("link[rel]").toArray().filter((el) => {
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/);
    const href = ($(el).attr("href") || "").trim();
    return rel.includes("stylesheet") && (/^https?:\/\//i.test(href) || href.startsWith("//"));
  });
  const crossOriginStylesheetsMissingIntegrity = stylesheetElsForSri.filter(
    (el) => !($(el).attr("integrity") || "").trim()
  ).length;

  const sri: SriSignals = {
    crossOriginScriptCount: crossOriginScripts.length,
    crossOriginScriptsMissingIntegrity,
    crossOriginStylesheetCount: stylesheetElsForSri.length,
    crossOriginStylesheetsMissingIntegrity,
  };

  /* ── target="_blank" & robots indexing directives ───────────────── */
  const blankTargetLinks = $("a[target]").toArray().filter((el) => ($(el).attr("target") || "").trim().toLowerCase() === "_blank");
  const blankTargetMissingNoopener = blankTargetLinks.filter((el) => {
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/);
    return !rel.includes("noopener") && !rel.includes("noreferrer");
  }).length;

  const metaRobotsContent = (doc.getMetaByName("robots") || "").toLowerCase();
  const metaGooglebotContent = (doc.getMetaByName("googlebot") || "").toLowerCase();
  const effectiveMetaRobots = [metaRobotsContent, metaGooglebotContent].filter(Boolean).join(", ");
  const xRobotsTagLower = (xRobotsTagValue || "").toLowerCase();

  const metaBlocksIndexing = hasNoindexDirective(effectiveMetaRobots);
  const headerBlocksIndexing = hasNoindexDirective(xRobotsTagLower);

  const linkSafety: LinkAndCrawlerSignals = {
    blankTargetLinkCount: blankTargetLinks.length,
    blankTargetMissingNoopener,
    xRobotsTagValue: xRobotsTagValue || null,
    xRobotsTagBlocksIndexing: headerBlocksIndexing,
    metaRobotsVsHeaderConflict:
      (headerBlocksIndexing !== metaBlocksIndexing) && (xRobotsTagLower.length > 0 || effectiveMetaRobots.length > 0),
    aiTrainingOptOut:
      /\b(?:noai|noimageai)\b/.test(effectiveMetaRobots) || /\b(?:noai|noimageai)\b/.test(xRobotsTagLower),
  };

  /* ── CSP-relevant origins, bucketed by resource type ─────────── */
  const originOf = (url: string): string | null => {
    try {
      const abs = url.startsWith("//") ? "https:" + url : url;
      if (!/^https?:\/\//i.test(abs)) return null;
      return new URL(abs).origin;
    } catch {
      return null;
    }
  };
  const collectOriginsFromEls = (els: Element[], attrName: string): string[] => {
    const set = new Set<string>();
    for (const el of els) {
      const val = ($(el).attr(attrName) || "").trim();
      const o = originOf(val);
      if (o) set.add(o);
    }
    return Array.from(set);
  };
  const FONT_HOSTS = /fonts\.gstatic\.com|use\.typekit\.net|fonts\.cdnfonts\.com/i;
  const rawScriptOrigins = collectOriginsFromEls($("script[src]").toArray(), "src");
  const stylesheetEls = $("link[rel]").toArray().filter((el) =>
    ($(el).attr("rel") || "").toLowerCase().split(/\s+/).includes("stylesheet")
  );
  const rawStyleOrigins = collectOriginsFromEls(stylesheetEls, "href");
  const imageOrigins = collectOriginsFromEls($("img[src]").toArray(), "src");
  const frameOrigins = collectOriginsFromEls($("iframe[src]").toArray(), "src");
  const preconnectEls = $("link[rel]").toArray().filter((el) =>
    ($(el).attr("rel") || "").toLowerCase().split(/\s+/).includes("preconnect")
  );
  const preconnectOrigins = collectOriginsFromEls(preconnectEls, "href");
  const fontOrigins = Array.from(
    new Set([...rawStyleOrigins.filter((o) => FONT_HOSTS.test(o)), ...preconnectOrigins.filter((o) => FONT_HOSTS.test(o))])
  );
  const styleOrigins = rawStyleOrigins.filter((o) => !FONT_HOSTS.test(o));
  const connectOrigins = rawScriptOrigins.filter((o) =>
    /google-analytics\.com|analytics\.google\.com|googletagmanager\.com|segment\.(io|com)|sentry\.io|mixpanel\.com|amplitude\.com/i.test(o)
  );

  const cspOrigins: CspOriginSignals = {
    scriptOrigins: rawScriptOrigins,
    styleOrigins,
    imageOrigins,
    frameOrigins,
    fontOrigins,
    connectOrigins,
  };

  /* ── Resource Hints & HTML Performance Hygiene (Zero-API) ───── */
  const NON_JS_SCRIPT_TYPES = new Set(["application/ld+json", "application/json", "text/plain", "text/template"]);
  const renderBlockingHeadScripts: string[] = [];
  $("head script[src]").each((_, el) => {
    const $s = $(el);
    const src = ($s.attr("src") || "").trim();
    if (!src) return;
    const type = ($s.attr("type") || "").trim().toLowerCase();
    if (type && NON_JS_SCRIPT_TYPES.has(type)) return;
    const isModule = type === "module";
    const isDefer = $s.attr("defer") !== undefined;
    const isAsync = $s.attr("async") !== undefined;
    if (!isModule && !isDefer && !isAsync) {
      if (renderBlockingHeadScripts.length < 10) renderBlockingHeadScripts.push(src);
    }
  });

  // Hero / above-the-fold images lacking fetchpriority="high"
  let heroImgCount = 0;
  let heroImgMissingFetchPriority = 0;
  const heroImgMissingFetchPrioritySamples: string[] = [];
  const seenHeroImgs = new Set<Element>();
  const considerHeroImg = (el: Element) => {
    if (seenHeroImgs.has(el) || heroImgCount >= 2) return;
    const $img = $(el);
    const loadingAttr = ($img.attr("loading") || "").trim().toLowerCase();
    if (loadingAttr === "lazy") return;
    const wAttr = parseInt(($img.attr("width") || "").trim(), 10);
    // Skip tiny icons/badges (< 120px explicit width)
    if (Number.isFinite(wAttr) && wAttr > 0 && wAttr < 120) return;
    const src = ($img.attr("src") || "").trim();
    if (!src || /^data:image\/svg\+xml/i.test(src)) return;
    seenHeroImgs.add(el);
    heroImgCount++;
    const fp = ($img.attr("fetchpriority") || "").trim().toLowerCase();
    if (fp !== "high") {
      heroImgMissingFetchPriority++;
      if (heroImgMissingFetchPrioritySamples.length < 3) {
        heroImgMissingFetchPrioritySamples.push(src.slice(0, 120));
      }
    }
  };
  $("header img, [class*='hero' i] img, [id*='hero' i] img").each((_, el) => considerHeroImg(el));
  if (heroImgCount === 0) {
    $("main img").each((_, el) => considerHeroImg(el));
  }

  const preloadCount = $("link[rel]").toArray().filter((el) => {
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/);
    return rel.includes("preload");
  }).length;
  const excessivePreloads = preloadCount > 4;

  // Font loading: Google Fonts display=swap & inline @font-face font-display
  let googleFontsMissingDisplaySwap = 0;
  let googleFontsLinksChecked = 0;
  $("link[rel]").toArray().forEach((el) => {
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/);
    if (!rel.includes("stylesheet")) return;
    const href = ($(el).attr("href") || "").trim();
    if (/fonts\.googleapis\.com\/css/i.test(href)) {
      googleFontsLinksChecked++;
      if (!/[?&]display=swap\b/i.test(href)) {
        googleFontsMissingDisplaySwap++;
      }
    }
  });

  let inlineFontFaceCount = 0;
  let inlineFontFaceMissingDisplaySwap = 0;
  const fontFaceMatches = styleBlocks.match(/@font-face\s*\{[^}]*\}/gi) || [];
  inlineFontFaceCount = fontFaceMatches.length;
  for (const block of fontFaceMatches) {
    if (!/font-display\s*:\s*swap\b/i.test(block)) {
      inlineFontFaceMissingDisplaySwap++;
    }
  }
  const fontDisplaySwapChecked = googleFontsLinksChecked > 0 || inlineFontFaceCount > 0;

  // Transfer compression (br / gzip / deflate / zstd) & HTTP/3 Alt-Svc hint
  const contentEncoding = responseMeta?.contentEncoding?.trim() || null;
  const transferEncoding = responseMeta?.transferEncoding?.trim() || null;
  const htmlSizeBytes =
    responseMeta?.htmlSizeBytes !== undefined && responseMeta?.htmlSizeBytes !== null
      ? responseMeta.htmlSizeBytes
      : Buffer.byteLength(html, "utf8");
  const isCompressed =
    responseMeta !== undefined
      ? /\b(?:br|gzip|deflate|zstd)\b/i.test(`${contentEncoding || ""} ${transferEncoding || ""}`)
      : null;
  const altSvcHeader = responseMeta?.altSvc?.trim() || null;
  const supportsHttp3Hint = !!altSvcHeader && /\bh3=/i.test(altSvcHeader);

  const htmlPerformance: HtmlPerformanceSignals = {
    renderBlockingHeadScripts,
    heroImgCount,
    heroImgMissingFetchPriority,
    heroImgMissingFetchPrioritySamples,
    preloadCount,
    excessivePreloads,
    fontDisplaySwapChecked,
    googleFontsMissingDisplaySwap,
    inlineFontFaceMissingDisplaySwap,
    htmlSizeBytes,
    contentEncoding,
    transferEncoding,
    isCompressed,
    altSvcHeader,
    supportsHttp3Hint,
  };

  /* ── SEO v2: RSS/Atom feeds, hreflang validation, canonical vs og:url, Rich Results ── */
  const feedAutodiscoveryUrls: { url: string; type: string; title: string | null }[] = [];
  $("link[rel]").toArray().forEach((el) => {
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/);
    if (!rel.includes("alternate")) return;
    const type = ($(el).attr("type") || "").trim().toLowerCase();
    if (
      type === "application/rss+xml" ||
      type === "application/atom+xml" ||
      type === "application/feed+json"
    ) {
      const href = ($(el).attr("href") || "").trim();
      if (href) {
        feedAutodiscoveryUrls.push({
          url: href,
          type,
          title: ($(el).attr("title") || "").trim() || null,
        });
      }
    }
  });

  const hreflangEntries: HreflangEntry[] = [];
  const hreflangInvalidCodes: string[] = [];
  const hreflangRelativeUrls: string[] = [];
  let hreflangHasXDefault = false;
  $("link[rel][hreflang]").each((_, el) => {
    const rel = ($(el).attr("rel") || "").toLowerCase().split(/\s+/);
    if (!rel.includes("alternate")) return;
    const lang = ($(el).attr("hreflang") || "").trim();
    const href = ($(el).attr("href") || "").trim();
    if (!lang && !href) return;
    hreflangEntries.push({ lang, href });
    if (lang.toLowerCase() === "x-default") hreflangHasXDefault = true;
    if (!isValidHreflangCode(lang)) {
      if (!hreflangInvalidCodes.includes(lang || "(empty)")) hreflangInvalidCodes.push(lang || "(empty)");
    }
    if (href && !/^https?:\/\//i.test(href)) {
      if (!hreflangRelativeUrls.includes(href)) hreflangRelativeUrls.push(href);
    }
  });

  const canonicalUrl = doc.getLinkByRel("canonical");
  const currentComparable = normalizeComparableUrl(canonicalUrl || effectiveBaseUrl, effectiveBaseUrl);
  const hreflangHasSelfRef =
    hreflangEntries.length === 0 ||
    (currentComparable !== null &&
      hreflangEntries.some((e) => normalizeComparableUrl(e.href, effectiveBaseUrl) === currentComparable));
  const hreflangMissingSelfRef = hreflangEntries.length >= 2 && !hreflangHasSelfRef;

  const hreflangIssues: string[] = [];
  if (hreflangInvalidCodes.length > 0) {
    hreflangIssues.push(`Invalid hreflang code(s): ${hreflangInvalidCodes.slice(0, 5).join(", ")}`);
  }
  if (hreflangRelativeUrls.length > 0) {
    hreflangIssues.push(`Relative hreflang URL(s) found (${hreflangRelativeUrls.length}) — use fully qualified https:// URLs`);
  }
  if (hreflangEntries.length >= 2 && !hreflangHasXDefault) {
    hreflangIssues.push("Multi-language hreflang cluster is missing an x-default fallback");
  }
  if (hreflangMissingSelfRef) {
    hreflangIssues.push("hreflang cluster does not include a self-referencing URL matching this page");
  }

  const ogUrl = socialMeta.ogUrl;
  const isAbsoluteHttpUrl = (u: string | null): u is string => !!u && /^https?:\/\//i.test(u);
  let canonicalVsOgUrlMismatch = false;
  if (isAbsoluteHttpUrl(canonicalUrl) && isAbsoluteHttpUrl(ogUrl)) {
    const normCanon = normalizeComparableUrl(canonicalUrl, effectiveBaseUrl);
    const normOg = normalizeComparableUrl(ogUrl, effectiveBaseUrl);
    if (normCanon && normOg && normCanon !== normOg) {
      canonicalVsOgUrlMismatch = true;
    }
  }

  const richResultIssues = Object.entries(missingRequiredFieldsByType)
    .filter(([, missing]) => missing.length > 0)
    .map(([type, missing]) => ({ type, missing }));

  const seoAdvanced: SeoAdvancedSignals = {
    feedAutodiscoveryUrls,
    hreflangCount: hreflangEntries.length,
    hreflangInvalidCodes,
    hreflangHasXDefault,
    hreflangRelativeUrls,
    hreflangMissingSelfRef,
    hreflangIssues,
    canonicalUrl,
    ogUrl,
    canonicalVsOgUrlMismatch,
    richResultIssues,
  };

  return {
    accessibility,
    techStack,
    htmlStructure,
    thirdPartyScripts,
    socialMeta,
    monetization,
    structuredData,
    answerReadiness,
    images,
    mobile,
    vibeCoded,
    sri,
    cspOrigins,
    linkSafety,
    htmlPerformance,
    seoAdvanced,
  };
}
