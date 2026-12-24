import * as cheerio from "cheerio";
/**
 * Shared HTML DOM parsing, robots.txt (RFC 9309), cookie, and domain
 * utilities built on `cheerio` (already a direct dependency of both the
 * Next.js app and `audityxe-cli`).
 *
 * Replaces brittle raw-HTML regexes across the audit engine so reversed
 * attributes (`content="..." name="..."`), unquoted attributes
 * (`lang=en`), and text inside `<script>` / `<style>` / `<svg>` / HTML
 * comments never trigger false positives or false negatives.
 */
export interface ParsedHtmlDocument {
    /** Cheerio instance over the full HTML document. */
    $: cheerio.CheerioAPI;
    /** Raw document with UTF-8 BOM stripped. */
    normalizedHtml: string;
    /** Clean `<head>` HTML with `<script>` and `<style>` removed. */
    headCleanHtml: string;
    /** Clean `<body>` HTML with `<script>`, `<style>`, `<noscript>`, and HTML comments removed. */
    bodyCleanHtml: string;
    /** Visible body text with `<script>`, `<style>`, `<noscript>`, and comments stripped. */
    visibleBodyText: string;
    /** Lowercased `visibleBodyText`. */
    visibleBodyLower: string;
    /** Raw `<body>` HTML with only `<script>`, `<style>`, and HTML comments stripped (keeps `<svg>`/`<noscript>` if needed). */
    bodyWithoutScriptsStylesComments: string;
    /** Non-framework HTML comments (excludes React 18 / Next.js streaming markers & empty comments). */
    realComments: string[];
    /** Effective base URL from `<base href="...">` if present and valid, else `baseUrl`. */
    effectiveBaseUrl: string;
    /** Convenience attribute lookups on `<meta>` / `<link>` tags (immune to reversed/unquoted attributes). */
    getMetaByName: (name: string) => string | null;
    getMetaByProperty: (prop: string) => string | null;
    getMetaByHttpEquiv: (equiv: string) => string | null;
    getLinkByRel: (rel: string) => string | null;
    getAllLinkRels: (rel: string) => {
        href: string;
        sizes: string | null;
        type: string | null;
        media: string | null;
    }[];
}
export declare function isFrameworkOrEmptyComment(rawComment: string): boolean;
export declare function stripHtmlComments(html: string): string;
export declare function stripBom(html: string): string;
export declare function parseHtmlDocument(rawHtml: string, baseUrl?: string): ParsedHtmlDocument;
/**
 * True when a robots meta / X-Robots-Tag directive value blocks indexing.
 * Recognizes both `noindex` and the official synonym `none` (meaning
 * `noindex, nofollow`), without falsely matching substrings like `noindexing`.
 */
export declare function hasNoindexDirective(...directiveValues: (string | null | undefined)[]): boolean;
/**
 * Strips UTF-8 BOM, leading whitespace, and leading HTML comments before
 * checking for the HTML5 `<!DOCTYPE html>` declaration (which is still
 * valid standards/HTML5 mode when preceded by comments).
 */
export declare function hasHtml5Doctype(html: string): boolean;
export interface RobotsRuleSet {
    allow: string[];
    disallow: string[];
}
export interface RobotsEvaluation {
    /** True when User-agent: * is blocked from the entire site (Disallow: / without overriding Allow: /). */
    blocksAllCrawlersForStar: boolean;
    /** True when `specificBotToken` is blocked from the entire site. */
    blocksAllForBot: boolean;
    /** Exact rule set that applies to `specificBotToken` (specific overrides `*`). */
    rulesForBot: RobotsRuleSet;
    /** Rule set that applies to `*`. */
    rulesForStar: RobotsRuleSet;
    /** Flat disallow patterns for `specificBotToken` (convenience alias for `rulesForBot.disallow`). */
    disallowRules: string[];
    /** Total number of Allow/Disallow directive lines parsed. */
    ruleCount: number;
    /** Declared Sitemap: URLs. */
    sitemapUrls: string[];
    /** Alias for `sitemapUrls`. */
    sitemaps: string[];
    /** Named AI crawlers from `aiCrawlerNames` that are explicitly blocked (Disallow: / without overriding Allow: /). */
    aiBotsBlocked: string[];
    /** Whether the parsed text contained at least one valid robots.txt directive (guards against HTML soft-404s). */
    looksLikeValidRobotsTxt: boolean;
}
/**
 * Matches a path against a robots.txt rule pattern per RFC 9309 §2.2.2:
 * - Supports `*` wildcard and `$` end-of-path anchor.
 * - Otherwise requires a valid path-segment / prefix boundary so
 *   `Disallow: /a` matches `/a` and `/a/page`, NOT `/about`!
 */
export declare function matchesRobotsPathRule(path: string, rule: string): boolean;
/**
 * Evaluates whether `path` is disallowed by `rules`, applying RFC 9309
 * longest-match Allow vs. Disallow precedence (Allow wins ties).
 */
export declare function isRobotsPathDisallowed(path: string, rules: RobotsRuleSet | RobotsEvaluation): boolean;
export declare function evaluateRobotsTxt(text: string, specificBotToken?: string, aiCrawlerNames?: readonly string[]): RobotsEvaluation;
/**
 * Returns the organizational / registrable apex domain for `hostname`
 * (e.g. `docs.github.com` → `github.com`, `app.bbc.co.uk` → `bbc.co.uk`,
 * `example.com` → `example.com`). Returns `null` for literal IP addresses.
 */
export declare function extractApexDomain(hostname: string): string | null;
/**
 * True if `hostname` is a subdomain hosted on a shared multi-tenant
 * platform (e.g. `myapp.vercel.app`, `user.github.io`, `site.netlify.app`).
 */
export declare function isPlatformHostedSubdomain(hostname: string): boolean;
export type CookieKind = "csrf" | "consent" | "ui_preference" | "tracking" | "session" | "other";
export interface ParsedCookie {
    name: string;
    raw: string;
    hasSecure: boolean;
    hasHttpOnly: boolean;
    sameSite: string | null;
    hasSameSite: boolean;
    isPersistent: boolean;
    kind: CookieKind;
}
export declare function classifyCookieName(name: string): CookieKind;
export declare function parseSetCookieHeader(raw: string): ParsedCookie;
export declare function extractSetCookieHeaders(headers: Headers): string[];
/**
 * True when a response looks like an HTML page (used to reject SPA soft-404
 * shells on `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/ads.txt`,
 * `/.well-known/security.txt`, `/manifest.json`, and `.js.map`).
 */
export declare function looksLikeHtmlResponse(contentType: string, body?: string): boolean;
