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
  getAllLinkRels: (rel: string) => { href: string; sizes: string | null; type: string | null; media: string | null }[];
}

/**
 * Framework SSR streaming comment patterns (React 18 / Next.js App Router
 * Suspense boundaries `<!--$-->`, `<!--/$-->`, `<!--$?-->`, `<!--/$?-->`,
 * `<!--$!-->`, `<!--$~-->`, empty comments) that appear in healthy modern
 * apps and should not be counted as leftover debug cruft.
 */
const FRAMEWORK_COMMENT_RE = /^\s*(?:\/\$|\$|\$!|\/\$!|\$\?|\/\$\?|\$~|\/\$~|\[if\b[\s\S]*?\]|<!\[endif\])?\s*$/i;

export function isFrameworkOrEmptyComment(rawComment: string): boolean {
  const inner = rawComment.replace(/^<!--/, "").replace(/-->$/, "").trim();
  if (!inner) return true;
  if (FRAMEWORK_COMMENT_RE.test(inner)) return true;
  // Next.js / React streaming edge markers like `$?`, `/$`, `$!`
  if (/^\/?\$[!~?]?(?:--)?$/.test(inner)) return true;
  return false;
}

export function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

export function stripBom(html: string): string {
  return html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
}

export function parseHtmlDocument(rawHtml: string, baseUrl = "https://example.com/"): ParsedHtmlDocument {
  const normalizedHtml = stripBom(rawHtml);
  const $ = cheerio.load(normalizedHtml);

  // Collect real non-framework HTML comments from raw HTML.
  const allComments = normalizedHtml.match(/<!--[\s\S]*?-->/g) || [];
  const realComments = allComments.filter((c) => !isFrameworkOrEmptyComment(c));

  // Effective `<base href="...">` if present and valid.
  let effectiveBaseUrl = baseUrl;
  const baseHrefRaw = $("base[href]").first().attr("href");
  if (baseHrefRaw && baseHrefRaw.trim()) {
    try {
      const resolved = new URL(baseHrefRaw.trim(), baseUrl).toString();
      if (/^https?:\/\//i.test(resolved)) effectiveBaseUrl = resolved;
    } catch {
      /* ignore malformed base href */
    }
  }

  // Clean `<head>` clone without `<script>` and `<style>`.
  const $head = cheerio.load(normalizedHtml);
  $head("script, style").remove();
  const headCleanHtml = stripHtmlComments($head("head").html() || "");

  // Clean `<body>` clones for safe structural/text extraction without mutating `$`.
  const $bodyForClean = cheerio.load(normalizedHtml);
  $bodyForClean("script, style, noscript, title").remove();
  const bodyCleanHtml = stripHtmlComments($bodyForClean("body").html() || $bodyForClean.root().html() || "");

  const $bodyNoScripts = cheerio.load(normalizedHtml);
  $bodyNoScripts("script, style").remove();
  const bodyWithoutScriptsStylesComments = stripHtmlComments(
    $bodyNoScripts("body").html() || $bodyNoScripts.root().html() || ""
  );

  // Visible body text: strip script, style, noscript, template, and HTML comments.
  const $bodyText = cheerio.load(normalizedHtml);
  $bodyText("script, style, noscript, template").remove();
  const visibleBodyText = ($bodyText("body").length ? $bodyText("body").text() : $bodyText.root().text())
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const visibleBodyLower = visibleBodyText.toLowerCase();

  const getMetaByName = (name: string): string | null => {
    const target = name.toLowerCase();
    let found: string | null = null;
    $("meta[name]").each((_, el) => {
      if (found !== null) return;
      const n = ($(el).attr("name") || "").trim().toLowerCase();
      if (n === target) {
        const content = $(el).attr("content");
        if (content !== undefined) found = content.trim();
      }
    });
    return found;
  };

  const getMetaByProperty = (prop: string): string | null => {
    const target = prop.toLowerCase();
    let found: string | null = null;
    $("meta[property]").each((_, el) => {
      if (found !== null) return;
      const p = ($(el).attr("property") || "").trim().toLowerCase();
      if (p === target) {
        const content = $(el).attr("content");
        if (content !== undefined) found = content.trim();
      }
    });
    if (found !== null) return found;
    // Some CMS/frameworks emit `name="og:..."` instead of `property="og:..."`
    return getMetaByName(target);
  };

  const getMetaByHttpEquiv = (equiv: string): string | null => {
    const target = equiv.toLowerCase();
    let found: string | null = null;
    $("meta[http-equiv]").each((_, el) => {
      if (found !== null) return;
      const e = ($(el).attr("http-equiv") || "").trim().toLowerCase();
      if (e === target) {
        const content = $(el).attr("content");
        if (content !== undefined) found = content.trim();
      }
    });
    return found;
  };

  const relIncludes = (relAttr: string | undefined, target: string): boolean => {
    if (!relAttr) return false;
    return relAttr
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .includes(target);
  };

  const getLinkByRel = (rel: string): string | null => {
    const target = rel.toLowerCase();
    let found: string | null = null;
    $("link[rel]").each((_, el) => {
      if (found !== null) return;
      if (relIncludes($(el).attr("rel"), target)) {
        const href = $(el).attr("href");
        if (href !== undefined && href.trim()) found = href.trim();
      }
    });
    return found;
  };

  const getAllLinkRels = (rel: string) => {
    const target = rel.toLowerCase();
    const out: { href: string; sizes: string | null; type: string | null; media: string | null }[] = [];
    $("link[rel]").each((_, el) => {
      if (relIncludes($(el).attr("rel"), target)) {
        const href = ($(el).attr("href") || "").trim();
        if (href) {
          out.push({
            href,
            sizes: $(el).attr("sizes")?.trim() ?? null,
            type: $(el).attr("type")?.trim() ?? null,
            media: $(el).attr("media")?.trim() ?? null,
          });
        }
      }
    });
    return out;
  };

  return {
    $,
    normalizedHtml,
    headCleanHtml,
    bodyCleanHtml,
    visibleBodyText,
    visibleBodyLower,
    bodyWithoutScriptsStylesComments,
    realComments,
    effectiveBaseUrl,
    getMetaByName,
    getMetaByProperty,
    getMetaByHttpEquiv,
    getLinkByRel,
    getAllLinkRels,
  };
}

/**
 * True when a robots meta / X-Robots-Tag directive value blocks indexing.
 * Recognizes both `noindex` and the official synonym `none` (meaning
 * `noindex, nofollow`), without falsely matching substrings like `noindexing`.
 */
export function hasNoindexDirective(...directiveValues: (string | null | undefined)[]): boolean {
  const combined = directiveValues.filter((v): v is string => typeof v === "string" && v.trim().length > 0).join(",");
  if (!combined) return false;
  // Strip optional `:bot` prefixes in X-Robots-Tag (e.g. `googlebot: noindex`)
  // or semicolon-separated directives (e.g. `max-snippet:-1; noindex`).
  const normalized = combined.toLowerCase().replace(/;/g, ",");
  const tokens = normalized.split(",").map((t) => t.trim()).filter(Boolean);
  for (const raw of tokens) {
    const lastColon = raw.lastIndexOf(":");
    const directive = lastColon >= 0 && /^(googlebot|bingbot|robots|adsbot|otherbot):/.test(raw)
      ? raw.slice(lastColon + 1).trim()
      : raw;
    if (directive === "noindex" || directive === "none") return true;
  }
  return false;
}

/**
 * Strips UTF-8 BOM, leading whitespace, and leading HTML comments before
 * checking for the HTML5 `<!DOCTYPE html>` declaration (which is still
 * valid standards/HTML5 mode when preceded by comments).
 */
export function hasHtml5Doctype(html: string): boolean {
  const stripped = stripBom(html).replace(/^(?:\s|<!--[\s\S]*?-->)*/i, "");
  return /^<!doctype\s+html\b/i.test(stripped);
}

/* ────────────────────────────────────────────────────────────────
   RFC 9309 Robots.txt parser (shared across analyze & crawlers)
   ──────────────────────────────────────────────────────────────── */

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

interface ParsedRobotsGroup {
  agents: string[];
  allow: string[];
  disallow: string[];
}

function stripRobotsComment(line: string): string {
  // RFC 9309 allows `#` comments anywhere on a line.
  const hashIdx = line.indexOf("#");
  return (hashIdx >= 0 ? line.slice(0, hashIdx) : line).trim();
}

function parseRobotsGroups(text: string): { groups: ParsedRobotsGroup[]; sitemapUrls: string[]; ruleCount: number; directiveCount: number } {
  const groups: ParsedRobotsGroup[] = [];
  const sitemapUrls: string[] = [];
  let ruleCount = 0;
  let directiveCount = 0;

  let current: ParsedRobotsGroup | null = null;
  let expectingAgents = false;

  const flush = () => {
    if (current && current.agents.length > 0) {
      groups.push(current);
    }
    current = null;
    expectingAgents = false;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripRobotsComment(rawLine);
    if (!line) {
      // Blank lines separate records in strict parsing, but per RFC 9309
      // multiple User-agent lines with blank lines between them before any
      // rule still belong to the same group; keep `expectingAgents` intact
      // only if no rules have been seen in this group yet.
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (key === "sitemap") {
      directiveCount++;
      if (value) sitemapUrls.push(value);
      continue;
    }

    if (key === "user-agent") {
      directiveCount++;
      if (!value) continue;
      const agent = value.toLowerCase();
      if (!current || !expectingAgents) {
        // Start a new group when we already saw rules in the previous group,
        // or when there is no active group.
        if (current && (current.allow.length > 0 || current.disallow.length > 0)) {
          flush();
        }
        if (!current) current = { agents: [], allow: [], disallow: [] };
        current.agents.push(agent);
        expectingAgents = true;
      } else {
        // Consecutive `User-agent:` lines belong to the SAME group (RFC 9309 §2.2.1).
        current.agents.push(agent);
      }
      continue;
    }

    if (key === "allow" || key === "disallow") {
      directiveCount++;
      expectingAgents = false;
      if (!current) continue; // Rules before any User-agent don't apply to any group
      ruleCount++;
      if (key === "allow" && value) current.allow.push(value);
      if (key === "disallow" && value) current.disallow.push(value);
    }
  }
  flush();

  return { groups, sitemapUrls, ruleCount, directiveCount };
}

function mergeMatchingGroups(groups: ParsedRobotsGroup[], matcher: (agent: string) => boolean): RobotsRuleSet {
  const allow: string[] = [];
  const disallow: string[] = [];
  for (const g of groups) {
    if (g.agents.some(matcher)) {
      allow.push(...g.allow);
      disallow.push(...g.disallow);
    }
  }
  return { allow, disallow };
}

/**
 * Matches a path against a robots.txt rule pattern per RFC 9309 §2.2.2:
 * - Supports `*` wildcard and `$` end-of-path anchor.
 * - Otherwise requires a valid path-segment / prefix boundary so
 *   `Disallow: /a` matches `/a` and `/a/page`, NOT `/about`!
 */
export function matchesRobotsPathRule(path: string, rule: string): boolean {
  if (!rule) return false;
  if (rule === "/") return path.startsWith("/");

  const hasWildcard = rule.includes("*");
  const endsWithAnchor = rule.endsWith("$");
  const rawPattern = endsWithAnchor ? rule.slice(0, -1) : rule;

  if (hasWildcard) {
    const escaped = rawPattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    const re = new RegExp(`^${escaped}${endsWithAnchor ? "$" : ""}`);
    return re.test(path);
  }

  if (endsWithAnchor) {
    return path === rawPattern;
  }

  // Path-boundary matching per RFC 9309:
  // - If rule ends with `/` (e.g. `/admin/`), `/admin/` and `/admin/foo` match.
  // - If rule is `/a`, `/a` and `/a/` and `/a/b` match, while `/about` does NOT match!
  if (path === rawPattern) return true;
  if (rawPattern.endsWith("/")) return path.startsWith(rawPattern);
  return path.startsWith(rawPattern + "/");
}

/**
 * Evaluates whether `path` is disallowed by `rules`, applying RFC 9309
 * longest-match Allow vs. Disallow precedence (Allow wins ties).
 */
export function isRobotsPathDisallowed(path: string, rules: RobotsRuleSet | RobotsEvaluation): boolean {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const ruleSet: RobotsRuleSet = "rulesForBot" in rules ? rules.rulesForBot : rules;
  let bestAllowLen = -1;
  let bestDisallowLen = -1;

  for (const r of ruleSet.allow) {
    if (matchesRobotsPathRule(normalizedPath, r) && r.length > bestAllowLen) {
      bestAllowLen = r.length;
    }
  }
  for (const r of ruleSet.disallow) {
    if (matchesRobotsPathRule(normalizedPath, r) && r.length > bestDisallowLen) {
      bestDisallowLen = r.length;
    }
  }

  if (bestDisallowLen < 0) return false;
  return bestAllowLen < bestDisallowLen;
}

function blocksEntireSite(rules: RobotsRuleSet): boolean {
  // Blocked from `/` unless an `Allow: /` (or `Allow: /*`) explicitly overrides it.
  const hasRootDisallow = rules.disallow.some((r) => r === "/" || r === "/*");
  if (!hasRootDisallow) return false;
  return isRobotsPathDisallowed("/", rules);
}

export function evaluateRobotsTxt(
  text: string,
  specificBotToken = "AudityxeBot",
  aiCrawlerNames: readonly string[] = []
): RobotsEvaluation {
  const { groups, sitemapUrls, ruleCount, directiveCount } = parseRobotsGroups(text);

  // Guard against HTML soft-404 shells returned as 200 OK on /robots.txt.
  const trimmed = text.trim();
  const looksLikeHtmlShell = /^\s*(<!doctype\s+html|<html\b)/i.test(trimmed) && directiveCount === 0;
  const looksLikeValidRobotsTxt = !looksLikeHtmlShell && (directiveCount > 0 || (trimmed.length === 0 && !/<html\b/i.test(trimmed)));

  const starRules = mergeMatchingGroups(groups, (a) => a === "*");
  const botLower = specificBotToken.toLowerCase();
  const exactBotRules = mergeMatchingGroups(groups, (a) => a === botLower || a.startsWith(botLower + "/"));
  // RFC 9309 §2.2.1: if a group specifically names our bot, it overrides `*`;
  // otherwise fall back to `*`, NEVER merge both.
  const rulesForBot =
    exactBotRules.allow.length > 0 || exactBotRules.disallow.length > 0 ? exactBotRules : starRules;

  const aiBotsBlocked: string[] = [];
  for (const name of aiCrawlerNames) {
    const lower = name.toLowerCase();
    const exact = mergeMatchingGroups(groups, (a) => a === lower || a.startsWith(lower + "/"));
    const effective =
      exact.allow.length > 0 || exact.disallow.length > 0 ? exact : starRules;
    if (blocksEntireSite(effective) && !aiBotsBlocked.includes(name)) {
      aiBotsBlocked.push(name);
    }
  }

  return {
    blocksAllCrawlersForStar: blocksEntireSite(starRules),
    blocksAllForBot: blocksEntireSite(rulesForBot),
    rulesForBot,
    rulesForStar: starRules,
    disallowRules: [...rulesForBot.disallow],
    ruleCount,
    sitemapUrls,
    sitemaps: sitemapUrls,
    aiBotsBlocked,
    looksLikeValidRobotsTxt,
  };
}

/* ────────────────────────────────────────────────────────────────
   Organizational / apex domain & platform-subdomain helpers
   ──────────────────────────────────────────────────────────────── */

/** Common two-level public suffixes where the registrable domain has 3 labels (e.g. example.co.uk). */
const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  "co.uk", "org.uk", "gov.uk", "ac.uk", "net.uk", "me.uk",
  "com.pk", "net.pk", "org.pk", "edu.pk", "gov.pk", "web.pk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.nz", "net.nz", "org.nz", "co.jp", "ne.jp", "or.jp",
  "com.br", "net.br", "org.br", "com.mx", "com.ar", "com.tr",
  "co.in", "net.in", "org.in", "co.za", "com.sg", "com.my",
  "com.hk", "com.tw", "com.cn", "com.ng", "com.eg", "com.sa",
  "co.kr", "co.id", "com.ph", "com.vn", "com.ua", "com.pl",
]);

/** Multi-tenant hosting platform domains where subdomains do not own the zone/email policy. */
const PLATFORM_APEX_SUFFIXES = new Set([
  "vercel.app", "netlify.app", "pages.dev", "github.io", "herokuapp.com",
  "web.app", "firebaseapp.com", "azurewebsites.net", "onrender.com",
  "fly.dev", "surge.sh", "workers.dev", "amplifyapp.com", "cloudfront.net",
  "webflow.io", "framer.website", "framer.app", "notion.site", "carrd.co",
]);

/**
 * Returns the organizational / registrable apex domain for `hostname`
 * (e.g. `docs.github.com` → `github.com`, `app.bbc.co.uk` → `bbc.co.uk`,
 * `example.com` → `example.com`). Returns `null` for literal IP addresses.
 */
export function extractApexDomain(hostname: string): string | null {
  const h = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (!h || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || h.includes(":")) return null;
  const parts = h.split(".").filter(Boolean);
  if (parts.length <= 2) return h;
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(lastTwo)) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

/**
 * True if `hostname` is a subdomain hosted on a shared multi-tenant
 * platform (e.g. `myapp.vercel.app`, `user.github.io`, `site.netlify.app`).
 */
export function isPlatformHostedSubdomain(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  const apex = extractApexDomain(h);
  if (!apex) return false;
  return PLATFORM_APEX_SUFFIXES.has(apex) && h !== apex;
}

/* ────────────────────────────────────────────────────────────────
   Cookie parsing & classification helpers
   ──────────────────────────────────────────────────────────────── */

export type CookieKind = "csrf" | "consent" | "ui_preference" | "tracking" | "session" | "other";

export interface ParsedCookie {
  name: string;
  raw: string;
  hasSecure: boolean;
  hasHttpOnly: boolean;
  sameSite: string | null; // "strict" | "lax" | "none" | null
  hasSameSite: boolean;
  isPersistent: boolean;
  kind: CookieKind;
}

const CSRF_COOKIE_RE = /(^|[_.-])(csrf|xsrf|requestverificationtoken|antiforgery)([_.-]|$)/i;
const CONSENT_COOKIE_RE = /(cookie[_-]?(consent|yes|bot|law|notice|script)|optanon|onetrust|usercentrics|cc_cookie|gdpr[_-]?consent|cookiehub|complianz|klaro)/i;
const UI_PREF_COOKIE_RE = /^(theme|dark[_-]?mode|color[_-]?scheme|locale|lang(uage)?|sidebar|layout|tz|timezone|currency|cookie[_-]?pref)/i;
const TRACKING_COOKIE_RE = /^(_ga|_gid|_gcl|_fbp|_fbc|_gat|_uetsid|_uetvid|_hjid|_hjSession|_clck|_clsk|_ttp|_pin_unauth|_tt_enable|IDE|test_cookie|ajs_|mp_)/i;
const SESSION_COOKIE_RE = /(sess|sid|auth|token|jwt|next-auth|firebase|connect\.sid|laravel_session|phpsessid|wordpress_logged_in|asp\.net_sessionid|jsessionid|remember_me)/i;

export function classifyCookieName(name: string): CookieKind {
  const n = name.trim();
  if (CSRF_COOKIE_RE.test(n)) return "csrf";
  if (CONSENT_COOKIE_RE.test(n)) return "consent";
  if (UI_PREF_COOKIE_RE.test(n)) return "ui_preference";
  if (TRACKING_COOKIE_RE.test(n)) return "tracking";
  if (SESSION_COOKIE_RE.test(n)) return "session";
  return "other";
}

export function parseSetCookieHeader(raw: string): ParsedCookie {
  const parts = raw.split(";").map((p) => p.trim());
  const first = parts[0] || "";
  const eq = first.indexOf("=");
  const name = (eq >= 0 ? first.slice(0, eq) : first).trim() || "unknown";

  let hasSecure = false;
  let hasHttpOnly = false;
  let sameSite: string | null = null;
  let isPersistent = false;

  for (const attr of parts.slice(1)) {
    const lower = attr.toLowerCase();
    if (lower === "secure") hasSecure = true;
    else if (lower === "httponly") hasHttpOnly = true;
    else if (lower.startsWith("samesite=")) {
      sameSite = lower.slice("samesite=".length).trim();
    } else if (lower.startsWith("max-age=") || lower.startsWith("expires=")) {
      isPersistent = true;
    }
  }

  return {
    name,
    raw,
    hasSecure,
    hasHttpOnly,
    sameSite,
    hasSameSite: sameSite !== null && sameSite.length > 0,
    isPersistent,
    kind: classifyCookieName(name),
  };
}

export function extractSetCookieHeaders(headers: Headers): string[] {
  const h = headers as unknown as { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === "function") {
    const list = h.getSetCookie();
    if (list.length > 0) return list;
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

/**
 * True when a response looks like an HTML page (used to reject SPA soft-404
 * shells on `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/ads.txt`,
 * `/.well-known/security.txt`, `/manifest.json`, and `.js.map`).
 */
export function looksLikeHtmlResponse(contentType: string, body = ""): boolean {
  if (/text\/html|application\/xhtml\+xml/i.test(contentType)) return true;
  if (!body) return false;
  const head = stripBom(body).slice(0, 512).trim();
  return /^<!doctype\s+html\b/i.test(head) || /^<html\b/i.test(head);
}
