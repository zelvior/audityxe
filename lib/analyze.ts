import {
  AuditModule,
  AuditResult,
  BannerDesign,
  CategoryKey,
  CategoryScore,
  CheckFinding,
  FixItem,
  SecurityGrade,
} from "./types";
import {
  hasHtml5Doctype,
  hasNoindexDirective,
  parseHtmlDocument,
} from "./html-parse";
import { detectSiteContext, SiteContext, SiteTypeConfidence } from "./site-context";
import { fetchSafe, SsrfBlockedError, validateTargetUrl } from "./url-safety";
import { fetchPageSpeedInsights, EMPTY_PAGESPEED_SUMMARY } from "./pagespeed";
import { fetchCruxSummary } from "./crux";
import { extractLegalPagePresence, probeLegalPages } from "./legal-pages";
import {
  buildCruxModule,
  buildDeepSignalModules,
  buildDnsSecurityModule,
  buildEmailAuthModule,
  buildPageSpeedModule,
  buildSecurityModule,
  buildSiteContextModule,
  buildTechnicalAndSeoModules,
  buildTlsModule,
} from "./audit-modules";
import { extractDeepSignals } from "./deep-signals";
import { generateJsonForTask } from "./ai";
import { resolveAuditMode } from "./audit-modes";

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

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MAX_URL_LENGTH = 2048;

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

export function normalizeAuditUrl(rawUrl: string, options: { allowLocal?: boolean } = {}): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) throw new Error("A URL is required.");
  if (trimmed.length > MAX_URL_LENGTH) throw new Error("That URL is too long.");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("Please enter a valid website URL (for example, https://example.com).");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs can be audited.");
  }
  const safe = validateTargetUrl(parsed.toString(), { allowLocal: options.allowLocal });
  safe.hash = "";
  return safe.toString();
}

/**
 * Fetches a URL following redirects manually so we can measure TRUE TTFB
 * (time until headers of the final 2xx HTML response arrive — NOT full body
 * download + redirects!) and detect redirect loops, missing HTTPS upgrades,
 * and HTTPS -> HTTP downgrades accurately.
 */
export async function fetchPageSnapshot(targetUrl: string, timeoutMs = 12000, allowLocal = false): Promise<FetchSnapshot> {
  const redirectChain: FetchSnapshot["redirectChain"] = [];
  const visited = new Set<string>();
  let currentUrl = targetUrl;
  let httpsDowngradeDetected = false;
  let redirectLoopDetected = false;
  let httpsUpgradeMissing = false;

  const startAll = Date.now();
  let lastRes: Response | null = null;
  let finalHeaders: Record<string, string> = {};
  let setCookieHeaders: string[] = [];
  let ttfbMs = 0;

  for (let hop = 0; hop < 10; hop++) {
    if (visited.has(currentUrl)) {
      redirectLoopDetected = true;
      break;
    }
    visited.add(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const hopStart = Date.now();
    try {
      const res = await fetchSafe(currentUrl, {
        method: "GET",
        redirect: "manual",
        timeoutMs,
        allowLocal,
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      }).finally(() => clearTimeout(timer));

      const hopTtfb = Date.now() - hopStart;
      const loc = res.headers.get("location");
      const hdrs = headersToRecord(res.headers);
      const isRedirect = res.status >= 300 && res.status < 400 && !!loc;

      redirectChain.push({
        url: currentUrl,
        status: res.status,
        location: loc,
        server: hdrs["server"] || null,
        xPoweredBy: hdrs["x-powered-by"] || null,
        via: hdrs["via"] || null,
        timingMs: hopTtfb,
      });

      if (isRedirect && loc) {
        let nextAbs: string | null = null;
        try {
          nextAbs = new URL(loc, currentUrl).toString();
          validateTargetUrl(nextAbs, { allowLocal });
        } catch {
          nextAbs = null;
        }
        if (nextAbs && currentUrl.startsWith("https://") && nextAbs.startsWith("http://")) {
          httpsDowngradeDetected = true;
        }
        if (nextAbs) {
          await res.body?.cancel().catch(() => {});
          currentUrl = nextAbs;
          continue;
        }
      }

      lastRes = res;
      finalHeaders = hdrs;
      ttfbMs = hopTtfb;
      setCookieHeaders =
        typeof res.headers.getSetCookie === "function"
          ? res.headers.getSetCookie()
          : hdrs["set-cookie"]
            ? [hdrs["set-cookie"]]
            : [];
      break;
    } catch (err) {
      clearTimeout(timer);
      if (hop === 0 && !lastRes) {
        return {
          requestedUrl: targetUrl,
          finalUrl: currentUrl,
          statusCode: 0,
          headers: {},
          setCookieHeaders: [],
          html: "",
          ttfbMs: 0,
          totalFetchMs: Date.now() - startAll,
          redirectChain,
          httpsUpgradeMissing: targetUrl.startsWith("http://"),
          httpsDowngradeDetected: false,
          redirectLoopDetected: false,
          cookiesOmittedPossiblyBotGated: false,
          error: err instanceof Error ? err.message : "Failed to fetch page.",
        };
      }
      break;
    }
  }

  const finalUrl = currentUrl;
  if (targetUrl.startsWith("http://") && !finalUrl.startsWith("https://") && !redirectLoopDetected) {
    httpsUpgradeMissing = true;
  }

  let html = "";
  let totalFetchMs = Date.now() - startAll;
  let cookiesOmittedPossiblyBotGated = false;

  if (lastRes) {
    try {
      html = await lastRes.text();
    } catch {
      html = "";
    }
    totalFetchMs = Date.now() - startAll;
    if (
      setCookieHeaders.length === 0 &&
      (lastRes.status === 403 ||
        lastRes.status === 429 ||
        /cf-mitigated|x-vercel-mitigated/i.test(Object.keys(finalHeaders).join(",")))
    ) {
      cookiesOmittedPossiblyBotGated = true;
    }
  }

  return {
    requestedUrl: targetUrl,
    finalUrl,
    statusCode: lastRes?.status ?? 0,
    headers: finalHeaders,
    setCookieHeaders,
    html,
    ttfbMs,
    totalFetchMs,
    redirectChain,
    httpsUpgradeMissing,
    httpsDowngradeDetected,
    redirectLoopDetected,
    cookiesOmittedPossiblyBotGated,
    htmlSizeBytes: html ? Buffer.byteLength(html, "utf8") : 0,
    contentEncoding: finalHeaders["content-encoding"] || null,
    transferEncoding: finalHeaders["transfer-encoding"] || null,
    altSvc: finalHeaders["alt-svc"] || null,
    error: !lastRes ? "Failed to fetch page." : undefined,
  };
}

// =============================================================================
// Pure DOM & Content Analyzers (Exported for deterministic unit testing!)
// =============================================================================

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

export function analyzeHtmlStructureAndContent(html: string, xRobotsTag: string | null = null): HtmlContentAnalysis {
  const doc = parseHtmlDocument(html);
  const { $ } = doc;

  // 1. HTML5 DOCTYPE (BOM & comment tolerant)
  const hasDoctype = hasHtml5Doctype(html);

  // 2. Mixed content (excludes <a href="http://..."> and <link rel="canonical" href="http://...">!)
  const mixedContentUrls: string[] = [];
  const addMixed = (raw: string | undefined | null) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (/^http:\/\//i.test(trimmed) && !mixedContentUrls.includes(trimmed)) {
      mixedContentUrls.push(trimmed);
    }
  };

  const extractSrcsetUrls = (srcset: string) => {
    for (const entry of srcset.split(",")) {
      const u = entry.trim().split(/\s+/)[0];
      if (u) addMixed(u);
    }
  };

  $(
    'img[src], iframe[src], script[src], object[data], embed[src], audio[src], video[src], source[src], track[src], form[action]'
  ).each((_, el) => {
    const $el = $(el);
    const attr = $el.is("object") ? "data" : $el.is("form") ? "action" : "src";
    addMixed($el.attr(attr));
  });

  $("img[srcset], source[srcset]").each((_, el) => {
    const s = $(el).attr("srcset");
    if (s) extractSrcsetUrls(s);
  });

  const cssUrlRe = /url\(\s*['"]?(http:\/\/[^'")\s]+)['"]?\s*\)/gi;
  $("style").each((_, el) => {
    const css = $(el).html() || "";
    for (const m of css.matchAll(cssUrlRe)) addMixed(m[1]);
  });
  $("[style]").each((_, el) => {
    const styleAttr = $(el).attr("style") || "";
    for (const m of styleAttr.matchAll(cssUrlRe)) addMixed(m[1]);
  });

  // 3. Image alt coverage (allows alt="" for decorative images; includes <input type="image"> and <area>!)
  let totalImages = 0;
  let imagesMissingAlt = 0;
  $("img").each((_, el) => {
    totalImages++;
    if ($(el).attr("alt") === undefined) imagesMissingAlt++;
  });
  let hasInputImageMissingAlt = false;
  $('input[type="image" i]').each((_, el) => {
    totalImages++;
    const alt = $(el).attr("alt");
    const aria = $(el).attr("aria-label") || $(el).attr("aria-labelledby") || $(el).attr("title");
    if (alt === undefined && !aria) {
      imagesMissingAlt++;
      hasInputImageMissingAlt = true;
    }
  });
  let hasAreaMissingAlt = false;
  $("area[href]").each((_, el) => {
    totalImages++;
    const alt = $(el).attr("alt");
    const aria = $(el).attr("aria-label") || $(el).attr("aria-labelledby");
    if (alt === undefined && !aria) {
      imagesMissingAlt++;
      hasAreaMissingAlt = true;
    }
  });

  // 4. Heading hierarchy (DOM-based, ignores <script>, <style>, <svg><title>, <noscript>, <template>)
  const headings: { level: number; text: string }[] = [];
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    if ($(el).closest("svg, noscript, template").length > 0) return;
    const tag = el.tagName.toLowerCase();
    const level = Number(tag.slice(1));
    const text = $(el).text().replace(/\s+/g, " ").trim();
    headings.push({ level, text });
  });
  const h1s = headings.filter((h) => h.level === 1);
  const h1Count = h1s.length;
  const h1Texts = h1s.map((h) => h.text).filter(Boolean);

  const headingOrderIssues: string[] = [];
  if (headings.length > 0 && headings[0].level > 1) {
    headingOrderIssues.push(`Document starts with <h${headings[0].level}> without a leading <h1>.`);
  }
  for (let i = 1; i < headings.length; i++) {
    const prev = headings[i - 1].level;
    const curr = headings[i].level;
    if (curr > prev + 1) {
      headingOrderIssues.push(`Heading level jumps from <h${prev}> to <h${curr}> (skipped <h${prev + 1}>).`);
    }
  }

  // 5. Forms & unlabeled fields (includes <select>, <textarea>, <input> inside <form>)
  let formsCount = 0;
  let formFieldsTotal = 0;
  let formFieldsUnlabeled = 0;
  const labelForIds = new Set<string>();
  $("label[for]").each((_, el) => {
    const id = ($(el).attr("for") || "").trim();
    if (id) labelForIds.add(id);
  });
  $("form").each((_, form) => {
    formsCount++;
    $(form)
      .find("input, select, textarea")
      .each((_, field) => {
        const $f = $(field);
        if ($f.is("input")) {
          const t = ($f.attr("type") || "text").toLowerCase();
          if (["hidden", "submit", "button", "reset", "image"].includes(t)) return;
        }
        formFieldsTotal++;
        const id = ($f.attr("id") || "").trim();
        const hasWrappingLabel = $f.parents("label").length > 0;
        const hasForLabel = id ? labelForIds.has(id) : false;
        const hasAria = !!(($f.attr("aria-label") || "").trim() || ($f.attr("aria-labelledby") || "").trim() || ($f.attr("title") || "").trim());
        if (!hasWrappingLabel && !hasForLabel && !hasAria) {
          formFieldsUnlabeled++;
        }
      });
  });

  // 6. Meta refresh redirect (ONLY actual redirect `content="0; url=..."` — NOT periodic `content="300"`!)
  let hasMetaRefreshRedirect = false;
  $('meta[http-equiv="refresh" i]').each((_, el) => {
    const content = ($(el).attr("content") || "").trim();
    if (/^\d+(?:\.\d+)?\s*;\s*url\s*=/i.test(content)) {
      hasMetaRefreshRedirect = true;
    }
  });

  // 7. Skip link (broad WCAG-compliant detection)
  let hasSkipLink = false;
  $('a[href^="#"]').each((_, el) => {
    const href = ($(el).attr("href") || "").trim();
    const text = $(el).text().replace(/\s+/g, " ").trim();
    const aria = ($(el).attr("aria-label") || "").trim();
    if (
      /^#(?:main|content|skip|primary|main-content|maincontent)$/i.test(href) ||
      /skip\s+to\s+(?:main\s+)?(?:content|nav)|skip\s+nav|aller\s+au\s+contenu|zum\s+inhalt/i.test(`${text} ${aria}`)
    ) {
      hasSkipLink = true;
    }
  });

  // 8. Title, meta description, robots/noindex, canonical, viewport, lang
  const titleText = ($("title").first().text() || "").trim();
  const titleLength = titleText.length;
  const metaDescription = ($('meta[name="description" i]').first().attr("content") || "").trim();
  const metaDescriptionLength = metaDescription.length;
  const metaRobots =
    $('meta[name="robots" i], meta[name="googlebot" i]')
      .toArray()
      .map((el) => $(el).attr("content") || "")
      .join(", ") || null;
  const isNoindex = hasNoindexDirective(metaRobots, xRobotsTag);
  const hasCanonical = $('link[rel="canonical" i][href]').length > 0;
  const hasViewport = $('meta[name="viewport" i]').length > 0;
  const hasLangAttribute = !!($("html").first().attr("lang") || "").trim();

  // 9. Visible text, JS-rendered shell detection, word count
  const visibleText = doc.visibleBodyText;
  const wordCount = visibleText ? visibleText.split(/\s+/).filter(Boolean).length : 0;
  const isJsRenderedShell =
    wordCount < 120 &&
    (/<div[^>]+id=["'](?:root|app|__next|___gatsby|nuxt|svelte)["']/i.test(html) ||
      /<script[^>]+src=["'][^"']*\/_next\//i.test(html) ||
      /(?:You need to enable JavaScript|enable JavaScript to run this app)/i.test(html));

  // 10. DOM-based CTA detection (no double-counting!)
  let ctaCount = 0;
  let hasAboveFoldCta = false;
  const ctaTextRe =
    /\b(?:get started|start free|start trial|try free|sign up|signup|subscribe|buy now|shop now|book a demo|request demo|contact us|talk to sales|join now|download|claim|order now|get quote|start now|get audityxe score|get in touch)\b/i;
  const ctaActionSelector = 'a[href], button, input[type="submit" i], input[type="button" i], [role="button"]';

  const $visibleDoc = parseHtmlDocument(html);
  const $vis = $visibleDoc.$;
  $vis("script, style, noscript, svg, template").remove();
  let seenInMainOrBelow = 0;
  $vis(ctaActionSelector).each((_, el) => {
    const $el = $vis(el);
    if ($el.closest("nav, footer, [role='navigation'], [role='contentinfo']").length > 0) {
      return;
    }
    const label = `${$el.text()} ${$el.attr("value") || ""} ${$el.attr("aria-label") || ""}`.replace(/\s+/g, " ").trim();
    const cls = `${$el.attr("class") || ""}`.toLowerCase();
    const looksLikeCta =
      ctaTextRe.test(label) ||
      /\b(?:btn-primary|cta-button|button-primary|primary-cta)\b/.test(cls) ||
      $el.is("button, input[type='submit'], [role='button']");
    if (!looksLikeCta) return;

    ctaCount++;
    const inHeroOrHeader =
      $el.closest("header, [class*='hero' i], [id*='hero' i], [class*='banner' i], [class*='above-fold' i]").length > 0 ||
      seenInMainOrBelow < 25;
    if (inHeroOrHeader) {
      hasAboveFoldCta = true;
    }
    seenInMainOrBelow++;
  });

  // 11. Readability (Flesch-Kincaid — non-Latin & periodless-safe!)
  const readability = computeReadability(visibleText);

  return {
    hasDoctype,
    mixedContentUrls,
    totalImages,
    imagesMissingAlt,
    hasInputImageMissingAlt,
    hasAreaMissingAlt,
    h1Count,
    h1Texts,
    headingOrderIssues,
    formsCount,
    formFieldsTotal,
    formFieldsUnlabeled,
    hasMetaRefreshRedirect,
    hasSkipLink,
    titleText,
    titleLength,
    metaDescription,
    metaDescriptionLength,
    isNoindex,
    hasCanonical,
    hasViewport,
    hasLangAttribute,
    wordCount,
    isJsRenderedShell,
    ctaCount,
    hasAboveFoldCta,
    readability,
  };
}

export function computeReadability(text: string): HtmlContentAnalysis["readability"] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 20) {
    return {
      skippedNonLatin: false,
      fleschReadingEase: null,
      avgWordsPerSentence: null,
      label: "Not enough visible prose text to assess readability.",
    };
  }

  const letters = text.match(/\p{L}/gu) || [];
  const latinLetters = text.match(/[A-Za-z]/g) || [];
  if (letters.length > 0 && latinLetters.length / letters.length < 0.5) {
    return {
      skippedNonLatin: true,
      fleschReadingEase: null,
      avgWordsPerSentence: null,
      label: "Non-Latin script detected — English Flesch-Kincaid readability skipped.",
    };
  }

  const punctuatedSentences = text
    .split(/[.!?؟。？！]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const hasSentenceEnders = /[.!?؟。？！]/u.test(text);
  const sentenceCount = hasSentenceEnders
    ? Math.max(1, punctuatedSentences.length)
    : Math.max(1, Math.round(words.length / 18));

  const countSyllables = (word: string): number => {
    const clean = word.toLowerCase().replace(/[^a-z]/g, "");
    if (clean.length <= 3) return 1;
    const stripped = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
    const groups = stripped.match(/[aeiouy]{1,2}/g);
    return Math.max(1, groups ? groups.length : 1);
  };

  const totalSyllables = words.reduce((sum, w) => sum + countSyllables(w), 0);
  const avgWordsPerSentence = words.length / sentenceCount;
  const avgSyllablesPerWord = totalSyllables / words.length;
  const rawFlesch = 206.835 - 1.015 * avgWordsPerSentence - 84.6 * avgSyllablesPerWord;
  const fleschReadingEase = Math.max(0, Math.min(100, Math.round(rawFlesch * 10) / 10));

  let label = `Flesch Reading Ease ${fleschReadingEase} (avg ${avgWordsPerSentence.toFixed(1)} words/sentence).`;
  if (!hasSentenceEnders) {
    label += " (Estimated sentence boundaries — limited punctuation in visible text.)";
  }
  return { skippedNonLatin: false, fleschReadingEase, avgWordsPerSentence: Math.round(avgWordsPerSentence * 10) / 10, label };
}

// =============================================================================
// Security Headers, CSP, HSTS, Referrer-Policy, COOP, Permissions-Policy, Cache-Control, CORS
// =============================================================================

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
export function computeSecurityHeadersGrade(
  analysis: Pick<SecurityHeadersAnalysis, "score" | "metrics">,
  options: { isHttps: boolean; hasCriticalExposure?: boolean }
): SecurityGrade {
  const m = analysis.metrics;
  if (!options.isHttps || options.hasCriticalExposure) return "F";
  const hasCriticalCors = analysis.score <= 2.5 || (m.corsWildcardPublicHtml === false && false);
  void hasCriticalCors;
  if (!m.hasHsts && !m.hasCsp && !m.nosniffValid) return "F";
  if (analysis.score < 5.5 || (!m.hasHsts && !m.nosniffValid)) return "D";
  if (analysis.score < 7.0 || !m.hasHsts) return "C";
  if (analysis.score < 8.5 || !m.hasCsp) return "B";

  const hasClickjackProtection = m.xFrameOptionsValid || m.cspHasFrameAncestors;
  const hasIsolationHeader = m.coepEffective || m.corpEffective;
  const cspQualityOk = m.cspStrict && (m.cspQualityScore ?? 0) >= 70;
  const allHardeningPresent =
    m.hasHsts &&
    m.hstsPreloadReady &&
    cspQualityOk &&
    m.nosniffValid &&
    hasClickjackProtection &&
    m.referrerPolicyValid &&
    m.coopEffective &&
    hasIsolationHeader &&
    m.permissionsPolicyUnsafeWildcards.length === 0 &&
    !m.serverVersionDisclosed &&
    !m.poweredByVersionDisclosed &&
    !m.cacheControlPublicOnSensitivePage &&
    analysis.score >= 9.0;

  return allHardeningPresent ? "A+" : "A";
}

export function analyzeSecurityHeaders(
  headers: Record<string, string>,
  finalUrl: string,
  html: string,
  siteContext?: SiteContext,
  corsProbe?: {
    originReflected: boolean;
    reflectWithCredentials: boolean;
    nullOriginWithCredentials: boolean;
    staticWildcardWithCredentials: boolean;
  }
): SecurityHeadersAnalysis {
  const findings: CheckFinding[] = [];
  const fail = (label: string, detail: string) => findings.push({ status: "fail", label, detail });
  const warn = (label: string, detail: string) => findings.push({ status: "warning", label, detail });
  const pass = (label: string, detail: string) => findings.push({ status: "pass", label, detail });

  const isHttps = finalUrl.startsWith("https://");

  // 1. HSTS (+ Preload readiness: max-age >= 31536000 + includeSubDomains + preload)
  const hstsRaw = headers["strict-transport-security"] || "";
  let hasHsts = false;
  let hstsMaxAge: number | null = null;
  let hstsIncludeSubDomains = false;
  let hstsPreload = false;
  let hstsPreloadReady = false;
  if (!isHttps) {
    warn(
      "HSTS not applicable over plain HTTP",
      "The site is served over HTTP without upgrading to HTTPS. Enable HTTPS first, then add Strict-Transport-Security."
    );
  } else if (!hstsRaw) {
    fail(
      "Missing Strict-Transport-Security (HSTS) header",
      "HTTPS is enabled, but the server does not send an HSTS header. Browsers won't enforce HTTPS on future visits (downgrade/SSL-stripping risk)."
    );
  } else {
    const maxAgeMatch = hstsRaw.match(/(?:^|;)\s*max-age\s*=\s*(?:"(\d+)"|(\d+))/i);
    if (!maxAgeMatch) {
      fail("Invalid HSTS header (missing max-age)", `Strict-Transport-Security header ("${hstsRaw}") is missing a valid max-age directive.`);
    } else {
      hstsMaxAge = Number(maxAgeMatch[1] ?? maxAgeMatch[2]);
      if (hstsMaxAge <= 0) {
        fail("HSTS disabled (max-age=0)", "Strict-Transport-Security sets max-age=0, which explicitly disables HSTS protection.");
      } else {
        hasHsts = true;
        hstsIncludeSubDomains = /\bincludeSubDomains\b/i.test(hstsRaw);
        hstsPreload = /\bpreload\b/i.test(hstsRaw);
        hstsPreloadReady = hstsMaxAge >= 31536000 && hstsIncludeSubDomains && hstsPreload;
        pass(
          "HSTS enabled",
          `Strict-Transport-Security active (max-age=${hstsMaxAge}${hstsIncludeSubDomains ? ", includeSubDomains" : ""}${hstsPreload ? ", preload" : ""}).`
        );
        if (!hstsPreloadReady) {
          const missingParts: string[] = [];
          if (hstsMaxAge < 31536000) missingParts.push(`max-age >= 31536000 (currently ${hstsMaxAge})`);
          if (!hstsIncludeSubDomains) missingParts.push("includeSubDomains");
          if (!hstsPreload) missingParts.push("preload");
          pass(
            "HSTS preload readiness (optional hardening)",
            `HSTS is active, and can be upgraded for browser HSTS preload eligibility by adding: ${missingParts.join(", ")}.`
          );
        } else {
          pass(
            "HSTS preload-ready",
            "Strict-Transport-Security meets all browser HSTS preload requirements (max-age >= 31536000, includeSubDomains, preload)."
          );
        }
      }
    }
  }

  // 2. CSP (+ Quality Score: object-src 'none', form-action, upgrade-insecure-requests, overly broad img-src *)
  const cspRaw = (headers["content-security-policy"] || headers["content-security-policy-report-only"] || "").trim();
  const cspEnforced = (headers["content-security-policy"] || "").trim();
  let hasCsp = false;
  let cspStrict = false;
  let cspHasFrameAncestors = false;
  let cspQualityScore: number | null = null;
  const cspQualityNotes: string[] = [];

  if (!cspRaw) {
    warn(
      "Missing Content-Security-Policy (CSP) header",
      "No Content-Security-Policy header was returned. A strong CSP mitigates XSS and data-injection attacks."
    );
  } else if (cspEnforced === "" && "content-security-policy" in headers) {
    fail("Empty Content-Security-Policy header", "A Content-Security-Policy header was sent with an empty value, providing zero protection.");
  } else {
    const cspLower = cspRaw.toLowerCase();
    const directives = new Map<string, string>();
    for (const part of cspLower.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const [name, ...rest] = trimmed.split(/\s+/);
      directives.set(name, rest.join(" "));
    }

    hasCsp = true;
    cspHasFrameAncestors = directives.has("frame-ancestors");

    const defaultSrc = directives.get("default-src") || "";
    const scriptSrc = `${directives.get("script-src") || ""} ${directives.get("script-src-elem") || ""} ${directives.get("script-src-attr") || ""}`.trim();
    const effectiveScript = scriptSrc || defaultSrc;

    const hasNonceOrHashOrStrictDynamic =
      /'nonce-[^']+'/.test(effectiveScript) ||
      /'sha(?:256|384|512)-[^']+'/.test(effectiveScript) ||
      /'strict-dynamic'/.test(effectiveScript);

    const hasUnsafeInlineScript = /'unsafe-inline'/.test(effectiveScript);
    const hasUnsafeEval = /'unsafe-eval'/.test(effectiveScript);
    const hasScriptWildcard =
      /(?:^|\s)\*(?:\s|$)/.test(effectiveScript) ||
      /(?:^|\s)data:(?:\s|$)/.test(effectiveScript) ||
      /(?:^|\s)http:(?:\s|$)/.test(effectiveScript);
    const baseUri = directives.get("base-uri") || "";
    const hasBaseUriWildcard = /(?:^|\s)\*(?:\s|$)/.test(baseUri);
    const frameAncestors = directives.get("frame-ancestors") || "";
    const hasFrameAncestorsWildcard = /(?:^|\s)\*(?:\s|$)/.test(frameAncestors);

    const cspIssues: string[] = [];
    if (!cspEnforced) cspIssues.push("CSP is Report-Only (not enforced)");
    if (hasUnsafeInlineScript && !hasNonceOrHashOrStrictDynamic) {
      cspIssues.push("allows 'unsafe-inline' without a nonce, hash, or 'strict-dynamic'");
    }
    if (hasUnsafeEval) cspIssues.push("allows 'unsafe-eval'");
    if (hasScriptWildcard) cspIssues.push("allows wildcard (*), data:, or http: in script-src");
    if (hasBaseUriWildcard) cspIssues.push("sets base-uri *");
    if (hasFrameAncestorsWildcard) cspIssues.push("sets frame-ancestors *");

    // CSP Quality Score (0–100): evaluates defense-in-depth directives respecting default-src fallbacks
    let qScore = 100;
    if (!cspEnforced) {
      qScore -= 25;
      cspQualityNotes.push("Report-Only mode (-25)");
    }
    if (hasUnsafeInlineScript && !hasNonceOrHashOrStrictDynamic) {
      qScore -= 20;
      cspQualityNotes.push("'unsafe-inline' without nonce/hash/strict-dynamic (-20)");
    }
    if (hasUnsafeEval) {
      qScore -= 15;
      cspQualityNotes.push("'unsafe-eval' allowed (-15)");
    }
    if (hasScriptWildcard) {
      qScore -= 25;
      cspQualityNotes.push("Wildcard/data:/http: in script-src (-25)");
    }

    const effectiveObjectSrc = directives.has("object-src") ? directives.get("object-src") || "" : defaultSrc;
    const hasSafeObjectSrc = /(?:^|\s)'none'(?:\s|$)/.test(effectiveObjectSrc) || /(?:^|\s)'self'(?:\s|$)/.test(effectiveObjectSrc);
    if (!hasSafeObjectSrc) {
      qScore -= 10;
      cspQualityNotes.push("Missing object-src 'none' (-10)");
    }

    const effectiveFormAction = directives.has("form-action") ? directives.get("form-action") || "" : defaultSrc;
    const hasSafeFormAction = directives.has("form-action")
      ? !/(?:^|\s)\*(?:\s|$)/.test(effectiveFormAction)
      : /(?:^|\s)'(?:none|self)'(?:\s|$)/.test(defaultSrc);
    if (!hasSafeFormAction) {
      qScore -= 10;
      cspQualityNotes.push("Missing restrictive form-action directive (-10)");
    }

    const effectiveImgSrc = directives.has("img-src") ? directives.get("img-src") || "" : defaultSrc;
    const hasBroadImgSrc = /(?:^|\s)\*(?:\s|$)/.test(effectiveImgSrc);
    if (hasBroadImgSrc) {
      qScore -= 5;
      cspQualityNotes.push("Overly broad img-src * (-5)");
    }

    const hasUpgradeInsecure = directives.has("upgrade-insecure-requests");
    if (isHttps && !hasUpgradeInsecure && !/(?:^|\s)https:(?:\s|$)/.test(defaultSrc) && !/(?:^|\s)'(?:none|self)'(?:\s|$)/.test(defaultSrc)) {
      qScore -= 5;
      cspQualityNotes.push("Consider upgrade-insecure-requests (-5)");
    }

    cspQualityScore = Math.max(0, Math.min(100, qScore));

    if (cspIssues.length > 0) {
      if (hasScriptWildcard || hasBaseUriWildcard || hasFrameAncestorsWildcard) {
        fail("Weak Content-Security-Policy", `CSP contains permissive directive(s): ${cspIssues.join("; ")} (Quality: ${cspQualityScore}/100).`);
      } else {
        warn("Content-Security-Policy could be tighter", `CSP ${cspIssues.join("; ")} (Quality: ${cspQualityScore}/100).`);
      }
    } else {
      cspStrict = !!cspEnforced;
      const extras = [
        hasSafeObjectSrc ? "object-src restricted" : null,
        hasSafeFormAction ? "form-action restricted" : null,
        hasUpgradeInsecure ? "upgrade-insecure-requests" : null,
      ].filter(Boolean);
      pass(
        `Content-Security-Policy configured (Quality: ${cspQualityScore}/100)`,
        hasNonceOrHashOrStrictDynamic
          ? `Enforced CSP with nonce/hash/'strict-dynamic' script protection${extras.length ? ` (${extras.join(", ")})` : ""}.`
          : `Enforced Content-Security-Policy header present without unsafe script directives${extras.length ? ` (${extras.join(", ")})` : ""}.`
      );
    }
  }

  // 3. X-Frame-Options
  const xfoRaw = (headers["x-frame-options"] || "").trim();
  const xfoUpper = xfoRaw.toUpperCase();
  let hasXFrameOptions = false;
  let xFrameOptionsValid = false;
  if (xfoRaw) {
    hasXFrameOptions = true;
    if (xfoUpper === "DENY" || xfoUpper === "SAMEORIGIN") {
      xFrameOptionsValid = true;
      pass("X-Frame-Options set", `X-Frame-Options: ${xfoUpper} protects against clickjacking.`);
    } else if (xfoUpper === "ALLOWALL" || xfoUpper.startsWith("ALLOW-FROM")) {
      xFrameOptionsValid = false;
      fail(
        `Unsafe or invalid X-Frame-Options: ${xfoRaw}`,
        xfoUpper === "ALLOWALL"
          ? "X-Frame-Options: ALLOWALL explicitly permits framing from any origin."
          : "X-Frame-Options: ALLOW-FROM is deprecated and ignored by modern browsers — use CSP frame-ancestors instead."
      );
    } else {
      xFrameOptionsValid = false;
      fail(`Invalid X-Frame-Options value: ${xfoRaw}`, "Valid X-Frame-Options values are DENY or SAMEORIGIN.");
    }
  } else if (cspHasFrameAncestors && !/\*/.test((headers["content-security-policy"] || "").match(/frame-ancestors\s+([^;]+)/i)?.[1] || "")) {
    pass("Clickjacking protection via CSP frame-ancestors", "CSP frame-ancestors is set (modern superseding replacement for X-Frame-Options).");
  } else {
    warn("Missing X-Frame-Options header", "Neither X-Frame-Options nor a restrictive CSP frame-ancestors directive is set (clickjacking risk).");
  }

  // 4. X-Content-Type-Options
  const xctoRaw = (headers["x-content-type-options"] || "").trim();
  let hasNosniff = false;
  let nosniffValid = false;
  if (!xctoRaw) {
    warn("Missing X-Content-Type-Options: nosniff", "Without nosniff, browsers may MIME-sniff responses and execute untrusted content as scripts.");
  } else {
    const tokens = xctoRaw
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.length === 1 && tokens[0] === "nosniff") {
      hasNosniff = true;
      nosniffValid = true;
      pass("X-Content-Type-Options: nosniff set", "MIME-type sniffing is disabled.");
    } else if (tokens.includes("nosniff")) {
      hasNosniff = true;
      nosniffValid = false;
      warn("Malformed X-Content-Type-Options header", `X-Content-Type-Options is "${xctoRaw}" — spec requires exactly "nosniff".`);
    } else {
      fail("Invalid X-Content-Type-Options header", `X-Content-Type-Options is "${xctoRaw}" — must be "nosniff".`);
    }
  }

  // 5. Referrer-Policy
  const rpRaw = (headers["referrer-policy"] || "").trim();
  const VALID_REFERRER_POLICIES = new Set([
    "no-referrer",
    "no-referrer-when-downgrade",
    "origin",
    "origin-when-cross-origin",
    "same-origin",
    "strict-origin",
    "strict-origin-when-cross-origin",
  ]);
  let referrerPolicyValid = false;
  if (!rpRaw) {
    pass("Default Referrer-Policy active", "No custom Referrer-Policy header set; modern browsers default to strict-origin-when-cross-origin.");
  } else {
    const tokens = rpRaw
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const validTokens = tokens.filter((t) => VALID_REFERRER_POLICIES.has(t));
    const effective = validTokens[validTokens.length - 1] || "";
    if (effective === "unsafe-url") {
      referrerPolicyValid = false;
      warn("Permissive Referrer-Policy: unsafe-url", "Referrer-Policy: unsafe-url leaks full URLs and query strings to third parties over HTTP and HTTPS.");
    } else if (validTokens.length > 0 && validTokens.length === tokens.length) {
      referrerPolicyValid = true;
      pass("Referrer-Policy configured", `Valid Referrer-Policy header ("${rpRaw}").`);
    } else {
      referrerPolicyValid = false;
      warn("Invalid Referrer-Policy header", `Referrer-Policy header "${rpRaw}" contains unrecognized token(s).`);
    }
  }

  // 6. COOP
  const coopRaw = (headers["cross-origin-opener-policy"] || "").trim().toLowerCase();
  let coopEffective = false;
  if (!coopRaw) {
    pass("COOP not set (optional)", "Cross-Origin-Opener-Policy is optional; setting same-origin provides cross-origin window isolation.");
  } else if (coopRaw === "unsafe-none") {
    coopEffective = false;
    warn("COOP set to unsafe-none", "Cross-Origin-Opener-Policy: unsafe-none explicitly disables cross-origin opener isolation.");
  } else if (coopRaw === "same-origin" || coopRaw === "same-origin-allow-popups") {
    coopEffective = true;
    pass("COOP configured", `Cross-Origin-Opener-Policy: ${coopRaw}.`);
  } else {
    warn("Invalid Cross-Origin-Opener-Policy", `Unrecognized COOP value "${coopRaw}".`);
  }

  // 6b. COEP (Cross-Origin-Embedder-Policy)
  const coepRaw = (headers["cross-origin-embedder-policy"] || "").trim().toLowerCase();
  let coepEffective = false;
  if (!coepRaw) {
    pass("COEP not set (optional)", "Cross-Origin-Embedder-Policy is optional; setting require-corp or credentialless enables cross-origin isolation.");
  } else if (coepRaw === "require-corp" || coepRaw === "credentialless") {
    coepEffective = true;
    pass("COEP configured", `Cross-Origin-Embedder-Policy: ${coepRaw} enables cross-origin isolation.`);
  } else if (coepRaw === "unsafe-none") {
    coepEffective = false;
    pass("COEP set to unsafe-none", "Cross-Origin-Embedder-Policy: unsafe-none (default browser behavior).");
  } else {
    warn("Invalid Cross-Origin-Embedder-Policy", `Unrecognized COEP value "${coepRaw}". Valid values are require-corp or credentialless.`);
  }

  // 6c. CORP (Cross-Origin-Resource-Policy)
  const corpRaw = (headers["cross-origin-resource-policy"] || "").trim().toLowerCase();
  let corpEffective = false;
  if (!corpRaw) {
    pass("CORP not set (optional)", "Cross-Origin-Resource-Policy is optional; setting same-origin or same-site blocks cross-origin resource embedding.");
  } else if (corpRaw === "same-origin" || corpRaw === "same-site") {
    corpEffective = true;
    pass("CORP configured", `Cross-Origin-Resource-Policy: ${corpRaw} protects against cross-origin resource leakage.`);
  } else if (corpRaw === "cross-origin") {
    corpEffective = false;
    pass("CORP set to cross-origin", "Cross-Origin-Resource-Policy: cross-origin permits cross-origin embedding (expected for public CDN assets).");
  } else {
    warn("Invalid Cross-Origin-Resource-Policy", `Unrecognized CORP value "${corpRaw}". Valid values are same-origin, same-site, or cross-origin.`);
  }

  // 7. Permissions-Policy
  const ppRaw = (headers["permissions-policy"] || "").trim();
  const permissionsPolicyUnsafeWildcards: string[] = [];
  if (ppRaw) {
    const sensitiveFeatures = new Set([
      "geolocation",
      "camera",
      "microphone",
      "payment",
      "usb",
      "serial",
      "bluetooth",
      "midi",
      "display-capture",
    ]);
    for (const part of ppRaw.split(",")) {
      const m = part.trim().match(/^([a-z0-9_-]+)\s*=\s*(.+)$/i);
      if (!m) continue;
      const feature = m[1].toLowerCase();
      const allowlist = m[2].trim();
      if (sensitiveFeatures.has(feature) && (allowlist === "*" || /\(\s*\*\s*\)/.test(allowlist))) {
        permissionsPolicyUnsafeWildcards.push(feature);
      }
    }
    if (permissionsPolicyUnsafeWildcards.length > 0) {
      fail(
        "Overly permissive Permissions-Policy wildcard",
        `Permissions-Policy allows unrestricted cross-origin access to sensitive feature(s): ${permissionsPolicyUnsafeWildcards.join(", ")}.`
      );
    } else {
      pass("Permissions-Policy configured", "Permissions-Policy header restricts browser feature access.");
    }
  }

  // 8. Server / X-Powered-By disclosure
  const serverRaw = (headers["server"] || "").trim();
  const poweredByRaw = (headers["x-powered-by"] || "").trim();
  const aspNetVer = (headers["x-aspnet-version"] || headers["x-aspnetmvc-version"] || "").trim();
  const versionRe = /\d+\.\d+/;

  let serverVersionDisclosed: string | null = null;
  if (serverRaw && versionRe.test(serverRaw)) {
    serverVersionDisclosed = serverRaw;
  }
  let poweredByVersionDisclosed: string | null = null;
  if (poweredByRaw && (versionRe.test(poweredByRaw) || /^asp\.net\b/i.test(poweredByRaw))) {
    poweredByVersionDisclosed = poweredByRaw;
  } else if (aspNetVer) {
    poweredByVersionDisclosed = `X-AspNet-Version: ${aspNetVer}`;
  }

  if (serverVersionDisclosed) {
    warn("Server version disclosed", `Server header exposes software version ("${serverVersionDisclosed}"), aiding targeted exploit lookup.`);
  }
  if (poweredByVersionDisclosed) {
    warn("Technology version disclosed", `Header exposes backend framework version ("${poweredByVersionDisclosed}").`);
  }
  if (!serverVersionDisclosed && !poweredByVersionDisclosed) {
    pass("No software version disclosure in response headers", "Server and X-Powered-By headers do not disclose specific version numbers.");
  }

  // 9. CORS
  const acao = (headers["access-control-allow-origin"] || "").trim();
  const acac = (headers["access-control-allow-credentials"] || "").trim().toLowerCase();
  const corsWildcardPublicHtml = acao === "*" && acac !== "true";

  if (corsProbe?.reflectWithCredentials || corsProbe?.staticWildcardWithCredentials) {
    fail(
      "Critical CORS misconfiguration: arbitrary origin allowed with credentials",
      "The server allows arbitrary cross-origin requests with Access-Control-Allow-Credentials: true, enabling authenticated data theft."
    );
  } else if (corsProbe?.nullOriginWithCredentials) {
    fail(
      "CORS allows null origin with credentials",
      "The server returns Access-Control-Allow-Origin: null with Access-Control-Allow-Credentials: true (exploitable via sandboxed iframes)."
    );
  } else if (corsProbe?.originReflected) {
    warn(
      "CORS reflects arbitrary Origin header",
      "An arbitrary cross-origin Origin header was reflected verbatim in Access-Control-Allow-Origin without an origin allowlist."
    );
  } else if (acao === "*" && acac === "true") {
    fail("Invalid CORS config (wildcard origin with credentials)", "Access-Control-Allow-Origin: * combined with Access-Control-Allow-Credentials: true is unsafe/misconfigured.");
  } else if (corsWildcardPublicHtml) {
    pass("CORS safe on public HTML", "Access-Control-Allow-Origin: * is present without credentials, which is normal for public web content.");
  } else {
    pass("No permissive CORS misconfiguration detected", "Cross-origin resource sharing does not reflect untrusted origins with credentials.");
  }

  // 10. Cache-Control on Sensitive Pages
  const ccRaw = (headers["cache-control"] || "").trim();
  const ccLower = ccRaw.toLowerCase();
  const knownDirectives = [
    "public",
    "private",
    "no-store",
    "no-cache",
    "must-revalidate",
    "immutable",
    "stale-while-revalidate",
    "stale-if-error",
  ];
  const cachingDirectives: string[] = [];
  for (const d of knownDirectives) {
    if (new RegExp(`(?:^|,\\s*)${d}(?:\\s|,|$)`, "i").test(ccLower)) cachingDirectives.push(d);
  }
  if (/(?:^|,\s*)s-maxage\s*=/i.test(ccLower)) cachingDirectives.push("s-maxage");
  else if (/(?:^|,\s*)max-age\s*=/i.test(ccLower)) cachingDirectives.push("max-age");

  const doc = parseHtmlDocument(html, finalUrl);
  const bodyTextSample = doc.visibleBodyLower.slice(0, 4000);
  const isAuthenticatedPrivatePage =
    /\b(?:sign out|log out|my account|billing details|api keys|dashboard|welcome back|account settings|payment method)\b/.test(
      bodyTextSample
    ) &&
    !!siteContext?.isWebApp &&
    !siteContext?.isLoginPage;

  const hasPublicCaching = /(?:^|,\s*)public\b/i.test(ccLower) || /(?:^|,\s*)s-maxage\s*=\s*[1-9]/i.test(ccLower);
  const hasNoStoreOrPrivate = /(?:^|,\s*)(?:no-store|private)\b/i.test(ccLower);

  let cacheControlPublicOnSensitivePage = false;
  if (hasPublicCaching && !hasNoStoreOrPrivate && isAuthenticatedPrivatePage) {
    cacheControlPublicOnSensitivePage = true;
    fail(
      "Sensitive authenticated page allows public caching",
      `Cache-Control "${ccRaw}" permits shared/public caching on an authenticated account/dashboard page. Use private, no-store.`
    );
  } else {
    pass("Cache-Control appropriate for page visibility", ccRaw ? `Cache-Control: ${ccRaw}.` : "No unsafe public caching on authenticated content detected.");
  }

  let score = 10;
  let hasCriticalExposure = false;
  for (const f of findings) {
    if (f.status === "fail") {
      score -= 2.5;
      if (/critical cors|wildcard origin with credentials|sensitive authenticated page/i.test(f.label)) {
        hasCriticalExposure = true;
      }
    } else if (f.status === "warn" || f.status === "warning") {
      score -= 1.0;
    }
  }
  score = Math.max(0, Math.min(10, Math.round(score * 10) / 10));

  const metrics: SecurityHeadersAnalysis["metrics"] = {
    hasHsts,
    hstsMaxAge,
    hstsIncludeSubDomains,
    hstsPreload,
    hstsPreloadReady,
    hasCsp,
    cspStrict,
    cspHasFrameAncestors,
    cspQualityScore,
    cspQualityNotes,
    hasXFrameOptions,
    xFrameOptionsValid,
    hasNosniff,
    nosniffValid,
    referrerPolicy: rpRaw || null,
    referrerPolicyValid,
    coopEffective,
    coepEffective,
    corpEffective,
    corpValue: corpRaw || null,
    permissionsPolicyUnsafeWildcards,
    serverVersionDisclosed,
    poweredByVersionDisclosed,
    corsWildcardPublicHtml,
    cacheControlPublicOnSensitivePage,
    cachingDirectives,
  };

  const grade = computeSecurityHeadersGrade({ score, metrics }, { isHttps, hasCriticalExposure });

  return {
    findings,
    score,
    grade,
    metrics,
  };
}

export async function probeActiveCors(
  targetUrl: string,
  timeoutMs = 4500,
  allowLocal = false
): Promise<{ originReflected: boolean; reflectWithCredentials: boolean; nullOriginWithCredentials: boolean; staticWildcardWithCredentials: boolean }> {
  const untrustedOrigin = "https://evil-audityxe-probe.invalid";
  const result = {
    originReflected: false,
    reflectWithCredentials: false,
    nullOriginWithCredentials: false,
    staticWildcardWithCredentials: false,
  };

  const probe = async (originVal: string) => {
    try {
      const res = await fetchSafe(targetUrl, {
        method: "GET",
        redirect: "follow",
        timeoutMs,
        allowLocal,
        headers: { "User-Agent": BROWSER_UA, Origin: originVal },
      });
      const acao = (res.headers.get("access-control-allow-origin") || "").trim();
      const acac = (res.headers.get("access-control-allow-credentials") || "").trim().toLowerCase();
      await res.body?.cancel().catch(() => {});
      return { acao, acac: acac === "true" };
    } catch {
      return null;
    }
  };

  const [untrustedRes, nullRes] = await Promise.all([probe(untrustedOrigin), probe("null")]);

  if (untrustedRes) {
    if (untrustedRes.acao === untrustedOrigin) {
      result.originReflected = true;
      if (untrustedRes.acac) result.reflectWithCredentials = true;
    } else if (untrustedRes.acao === "*" && untrustedRes.acac) {
      result.staticWildcardWithCredentials = true;
    }
  }
  if (nullRes && nullRes.acao === "null" && nullRes.acac) {
    result.nullOriginWithCredentials = true;
  }

  return result;
}

// =============================================================================
// Redirects & Cookies Analysis
// =============================================================================

export function analyzeRedirectsAndCookies(snapshot: FetchSnapshot, siteContext?: SiteContext): CheckFinding[] {
  const findings: CheckFinding[] = [];
  const pass = (label: string, detail: string) => findings.push({ status: "pass", label, detail });
  const warn = (label: string, detail: string) => findings.push({ status: "warning", label, detail });
  const fail = (label: string, detail: string) => findings.push({ status: "fail", label, detail });

  const hops = snapshot.redirectChain;
  if (snapshot.redirectLoopDetected) {
    fail("Redirect loop detected", `Redirect chain looped back to a previously visited URL (${hops.map((h) => `${h.status} ${h.url}`).join(" → ")}).`);
  } else if (snapshot.httpsDowngradeDetected) {
    fail(
      "HTTPS downgrade redirect detected",
      `Redirect chain downgraded an HTTPS request to unencrypted HTTP (${hops.map((h) => `${h.status} ${h.url}`).join(" → ")}).`
    );
  } else if (snapshot.httpsUpgradeMissing) {
    fail(
      "HTTPS upgrade missing",
      "The site was served over plain HTTP without redirecting to HTTPS. Configure a permanent 301 redirect to HTTPS."
    );
  } else if (hops.length > 3) {
    warn(
      `Long redirect chain (${hops.length} hops)`,
      `Redirect chain has ${hops.length} hops (${hops.map((h) => `${h.status} ${h.url}`).join(" → ")}), adding avoidable latency.`
    );
  } else {
    pass(
      hops.length > 1 ? "Healthy HTTPS redirect chain" : "No problematic redirects",
      hops.length > 1
        ? `Clean redirect to canonical HTTPS URL (${hops.length - 1} hop${hops.length === 2 ? "" : "s"}).`
        : "Page responded directly without problematic redirects or HTTPS downgrades."
    );
  }

  if (snapshot.cookiesOmittedPossiblyBotGated) {
    warn(
      "Cookie flags could not be fully verified",
      "The response appeared bot-gated or challenged before setting cookies; cookie security flags could not be verified."
    );
    return findings;
  }

  if (snapshot.setCookieHeaders.length === 0) {
    pass("No insecure cookies set", "The server did not set any cookies on this request.");
    return findings;
  }

  const isHttps = snapshot.finalUrl.startsWith("https://");
  const sessionCookieRe = /(?:session|sess|sid|auth|token|jwt|next-auth|phpsessid|jsessionid|asp\.net_sessionid|connect\.sid|laravel_session|remember_me)/i;
  const csrfConsentThemeRe = /(?:csrf|xsrf|_csrf|cookie.?consent|cookieconsent|cookiebot|onetrust|optanon|osano|theme|dark_?mode|color_?scheme|locale|lang|sidebar|tz|timezone)/i;
  const trackingCookieRe = /^(?:_ga|_gid|_gat|_gcl_|_fbp|_fbc|_clck|_clsk|_uetsid|_uetvid|_ttp|_pin_unauth|_hjid|_hjSession)/i;

  const insecureCookies: string[] = [];
  const missingHttpOnlySession: string[] = [];
  const sameSiteNoneSession: string[] = [];
  const trackingWithoutConsent: string[] = [];

  for (const raw of snapshot.setCookieHeaders) {
    const parsed = parseSingleSetCookie(raw);
    if (!parsed) continue;
    const { name, hasSecure, hasHttpOnly, sameSite } = parsed;

    const isSession = sessionCookieRe.test(name);
    const isJsAccessibleExpected = csrfConsentThemeRe.test(name);
    const isTracking = trackingCookieRe.test(name);

    if (isHttps && !hasSecure) {
      insecureCookies.push(`${name} (missing Secure)`);
    }
    if (sameSite === "none" && !hasSecure) {
      insecureCookies.push(`${name} (SameSite=None without Secure)`);
    }
    if (isSession && !isJsAccessibleExpected) {
      if (!hasHttpOnly) missingHttpOnlySession.push(name);
      if (sameSite === "none" && hasSecure) sameSiteNoneSession.push(name);
    }
    if (isTracking && !siteContext?.hasCookieConsentBanner) {
      trackingWithoutConsent.push(name);
    }
  }

  if (insecureCookies.length > 0) {
    fail("Insecure cookie flags detected", `Cookie(s) missing required Secure flag over HTTPS: ${insecureCookies.join("; ")}.`);
  }
  if (missingHttpOnlySession.length > 0) {
    warn("Session cookie missing HttpOnly", `Session/auth cookie(s) accessible to JavaScript (XSS theft risk): ${missingHttpOnlySession.join(", ")}.`);
  }
  if (sameSiteNoneSession.length > 0) {
    warn("Session cookie uses SameSite=None", `Session/auth cookie(s) (${sameSiteNoneSession.join(", ")}) use SameSite=None, increasing CSRF exposure.`);
  }
  if (trackingWithoutConsent.length > 0) {
    warn(
      "Tracking cookies set without visible consent banner",
      `Analytics/advertising cookie(s) (${trackingWithoutConsent.join(", ")}) were set before any visible cookie consent banner was detected.`
    );
  }

  if (
    insecureCookies.length === 0 &&
    missingHttpOnlySession.length === 0 &&
    sameSiteNoneSession.length === 0 &&
    trackingWithoutConsent.length === 0
  ) {
    pass(
      `Cookie flags verified (${snapshot.setCookieHeaders.length} cookie${snapshot.setCookieHeaders.length === 1 ? "" : "s"})`,
      "All observed cookies carry appropriate security attributes."
    );
  }

  return findings;
}

export function parseSingleSetCookie(raw: string): {
  name: string;
  hasSecure: boolean;
  hasHttpOnly: boolean;
  sameSite: "strict" | "lax" | "none" | null;
} | null {
  const parts = raw.split(";").map((p) => p.trim());
  const first = parts[0] || "";
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  if (!name) return null;

  let hasSecure = false;
  let hasHttpOnly = false;
  let sameSite: "strict" | "lax" | "none" | null = null;

  for (const attr of parts.slice(1)) {
    const lower = attr.toLowerCase();
    if (lower === "secure") hasSecure = true;
    else if (lower === "httponly") hasHttpOnly = true;
    else if (lower.startsWith("samesite=")) {
      const val = lower.slice("samesite=".length).trim();
      if (val === "strict" || val === "lax" || val === "none") sameSite = val;
    }
  }
  return { name, hasSecure, hasHttpOnly, sameSite };
}

// =============================================================================
// Aggregate Category Scoring, Fixes, and Full `runAudit` Orchestrator
// =============================================================================

export function scoreFromFindings(findings: CheckFinding[], baseScore = 10): number {
  let score = baseScore;
  for (const f of findings) {
    if (f.unverifiable) continue;
    if (f.status === "fail") score -= 2.2;
    else if (f.status === "warning") score -= 0.9;
  }
  return Math.max(0, Math.min(10, Math.round(score * 10) / 10));
}

export function deriveCategoriesAndOverall(input: {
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
}): { categories: CategoryScore[]; overall: number } {
  const { snapshot, htmlAnalysis, secHeaders, siteContext, modules, aeoBlockedCount } = input;

  const modById = new Map(modules.map((m) => [m.id, m]));
  const modScore = (id: string): number | null => {
    const m = modById.get(id);
    return m && m.score !== null ? m.score : null;
  };
  const hasCriticalIn = (id: string): boolean => modById.get(id)?.status === "critical";

  // 1. Security (integrates headers, TLS, DNS security, email auth, sensitive paths, CORS, cookies, redirects!)
  let securityScore = secHeaders.score;
  const tlsMod = modById.get("tls");
  if (tlsMod?.score !== null && tlsMod?.score !== undefined) {
    securityScore = (securityScore + tlsMod.score) / 2;
  }
  const dnsMod = modById.get("dns-security");
  if (dnsMod?.score !== null && dnsMod?.score !== undefined) {
    securityScore = securityScore * 0.85 + dnsMod.score * 0.15;
  }
  const emailMod = modById.get("email-auth");
  if (emailMod?.score !== null && emailMod?.score !== undefined) {
    securityScore = securityScore * 0.9 + emailMod.score * 0.1;
  }
  if (snapshot.httpsUpgradeMissing || snapshot.httpsDowngradeDetected || snapshot.redirectLoopDetected) {
    securityScore = Math.min(securityScore, 3.5);
  }
  if (hasCriticalIn("security-posture") || hasCriticalIn("tls") || hasCriticalIn("dns-security")) {
    securityScore = Math.min(securityScore, 3.0);
  }
  securityScore = Math.max(0, Math.min(10, Math.round(securityScore * 10) / 10));

  // 2. SEO (integrates title, meta, canonical, headings, noindex/X-Robots-Tag, broken links, crawl, AEO!)
  let seoScore = 9.5;
  if (htmlAnalysis.isNoindex) seoScore -= 4.5;
  if (!htmlAnalysis.isJsRenderedShell) {
    if (htmlAnalysis.titleLength === 0) seoScore -= 2.5;
    else if (htmlAnalysis.titleLength < 15 || htmlAnalysis.titleLength > 75) seoScore -= 0.6;
    if (htmlAnalysis.metaDescriptionLength === 0) seoScore -= 1.5;
    else if (htmlAnalysis.metaDescriptionLength < 50 || htmlAnalysis.metaDescriptionLength > 175) seoScore -= 0.4;
    if (htmlAnalysis.h1Count === 0) seoScore -= 1.8;
    else if (htmlAnalysis.h1Count > 1) seoScore -= 0.7;
  } else {
    seoScore -= 1.2;
  }
  if (!htmlAnalysis.hasCanonical) seoScore -= 0.7;
  if (htmlAnalysis.headingOrderIssues.length > 0) seoScore -= Math.min(1.5, htmlAnalysis.headingOrderIssues.length * 0.6);
  if (htmlAnalysis.hasMetaRefreshRedirect) seoScore -= 0.8;
  if (!htmlAnalysis.hasLangAttribute) seoScore -= 0.5;
  const seoModVal = modScore("seo");
  if (seoModVal !== null) seoScore = (seoScore + seoModVal) / 2;
  if (aeoBlockedCount > 0) seoScore -= Math.min(1.2, aeoBlockedCount * 0.3);
  if (input.lighthouseSeoScore !== null) seoScore = (seoScore + input.lighthouseSeoScore / 10) / 2;
  seoScore = Math.max(0, Math.min(10, Math.round(seoScore * 10) / 10));

  // 3. UI/UX (viewport, accessibility, forms, Lighthouse performance/a11y!)
  let uiuxScore = 9.2;
  if (!htmlAnalysis.hasViewport) uiuxScore -= 3.5;
  if (!htmlAnalysis.hasDoctype) uiuxScore -= 0.8;
  if (htmlAnalysis.mixedContentUrls.length > 0 && snapshot.finalUrl.startsWith("https://")) uiuxScore -= 1.8;
  const a11yModVal = modScore("accessibility");
  if (a11yModVal !== null) uiuxScore = (uiuxScore + a11yModVal) / 2;
  const htmlPerfModVal = modScore("html-performance");
  if (htmlPerfModVal !== null) uiuxScore = uiuxScore * 0.88 + htmlPerfModVal * 0.12;
  if (htmlAnalysis.formsCount > 0 && htmlAnalysis.formFieldsUnlabeled > 0) {
    uiuxScore -= Math.min(1.8, htmlAnalysis.formFieldsUnlabeled * 0.5);
  }
  if (input.lighthouseA11yScore !== null) uiuxScore = (uiuxScore + input.lighthouseA11yScore / 10) / 2;
  if (input.lighthousePerfScore !== null) uiuxScore = uiuxScore * 0.8 + (input.lighthousePerfScore / 10) * 0.2;
  else if (snapshot.ttfbMs > 1500) uiuxScore -= 0.8;
  uiuxScore = Math.max(0, Math.min(10, Math.round(uiuxScore * 10) / 10));

  // 4. CRO (DOM-based CTA without double-counting; NO <=4.0 cap on non-commercial sites!)
  let croScore = 8.6;
  if (!htmlAnalysis.isJsRenderedShell) {
    if (siteContext.isCommercial) {
      if (htmlAnalysis.ctaCount === 0) croScore -= 2.2;
      else if (!htmlAnalysis.hasAboveFoldCta) croScore -= 1.0;
    } else if (!siteContext.isLoginPage && !htmlAnalysis.hasAboveFoldCta && siteContext.siteType === "marketing") {
      croScore -= 0.8;
    }
    if (htmlAnalysis.wordCount < 100 && !siteContext.isLoginPage) {
      croScore -= 1.5;
    }
    if (htmlAnalysis.readability.fleschReadingEase !== null && htmlAnalysis.readability.fleschReadingEase < 25) {
      croScore -= 0.8;
    }
  }
  const legalModVal = modScore("site-context");
  if (legalModVal !== null) croScore = croScore * 0.75 + legalModVal * 0.25;
  const auxModVal = modScore("auxiliary-assets");
  if (auxModVal !== null) croScore = croScore * 0.85 + auxModVal * 0.15;
  if (input.lighthousePerfScore !== null) croScore = croScore * 0.85 + (input.lighthousePerfScore / 10) * 0.15;
  croScore = Math.max(0, Math.min(10, Math.round(croScore * 10) / 10));

  // 5. Messaging (clarity, value prop, readability, answer readiness, monetization hygiene)
  let messagingScore = 8.8;
  if (!htmlAnalysis.isJsRenderedShell) {
    if (!htmlAnalysis.titleText && !htmlAnalysis.h1Texts.length) messagingScore -= 3.0;
    if (htmlAnalysis.metaDescriptionLength === 0) messagingScore -= 1.2;
    if (htmlAnalysis.wordCount < 80 && !siteContext.isLoginPage) messagingScore -= 1.5;
    if (htmlAnalysis.readability.fleschReadingEase !== null && htmlAnalysis.readability.fleschReadingEase < 30) {
      messagingScore -= 0.8;
    }
  }
  const monetization = extractDeepSignals(
    snapshot.html,
    snapshot.headers["server"] || null,
    snapshot.headers["x-robots-tag"] || null,
    snapshot.finalUrl
  ).monetization;
  const adNetworkCount = (monetization.adSenseDetected ? 1 : 0) + monetization.otherAdNetworksDetected.length;
  if (adNetworkCount >= 3) messagingScore -= 1.0;
  messagingScore = Math.max(0, Math.min(10, Math.round(messagingScore * 10) / 10));

  // 6. Brand (Open Graph, social preview, favicon, structured data, canonical, build hygiene)
  let brandScore = 8.8;
  const socialModVal = modScore("social-meta");
  if (socialModVal !== null) brandScore = (brandScore + socialModVal) / 2;
  const techHygieneVal = modScore("tech-hygiene");
  if (techHygieneVal !== null) brandScore = (brandScore + techHygieneVal) / 2;
  brandScore = Math.max(0, Math.min(10, Math.round(brandScore * 10) / 10));

  const categories: CategoryScore[] = [
    { key: "messaging", label: "Messaging & Clarity", score: messagingScore },
    { key: "uiux", label: "UI/UX & Accessibility", score: uiuxScore },
    { key: "cro", label: "CRO & Conversion Path", score: croScore },
    { key: "seo", label: "SEO Foundations", score: seoScore },
    { key: "brand", label: "Brand & Social Presence", score: brandScore },
    { key: "security", label: "Security & Trust", score: securityScore },
  ];

  let overall = categories.reduce((sum, c) => sum + c.score, 0) / categories.length;
  // Critical security ceiling: never give a high overall score when critical security exposure exists!
  if (
    snapshot.httpsUpgradeMissing ||
    snapshot.httpsDowngradeDetected ||
    snapshot.redirectLoopDetected ||
    hasCriticalIn("security-posture") ||
    hasCriticalIn("tls") ||
    hasCriticalIn("dns-security")
  ) {
    overall = Math.min(overall, 5.0);
  }
  overall = Math.max(0, Math.min(10, Math.round(overall * 10) / 10));

  return { categories, overall };
}

export function buildFixesFromSnapshot(
  snapshot: FetchSnapshot,
  htmlAnalysis: HtmlContentAnalysis,
  secHeaders: SecurityHeadersAnalysis,
  extra?: {
    tlsFailed?: boolean;
    cookieIssues?: string[];
    xRobotsNoindex?: boolean;
    a11yIssues?: string[];
  }
): FixItem[] {
  const fixes: FixItem[] = [];
  let idx = 1;
  const pushFix = (category: string, target: string, problem: string, evidence: string, fix: string, snippet: string, language: string) => {
    fixes.push({ id: `fix-${idx++}`, category, target, problem, evidence, fix, snippet, language });
  };

  const lacksHttps = snapshot.httpsUpgradeMissing || !snapshot.finalUrl.startsWith("https://");
  if (lacksHttps) {
    pushFix(
      "Security",
      "Web Server / CDN TLS Redirect",
      "Site does not enforce HTTPS.",
      `Final URL: ${snapshot.finalUrl}`,
      "Redirect all HTTP traffic permanently (301) to HTTPS and install a valid TLS certificate.",
      `# Nginx HTTP -> HTTPS redirect\nserver {\n  listen 80;\n  server_name example.com;\n  return 301 https://$host$request_uri;\n}`,
      "nginx"
    );
  } else if (snapshot.httpsDowngradeDetected) {
    pushFix(
      "Security",
      "Redirect Configuration",
      "HTTPS request was downgraded to HTTP in redirect chain.",
      snapshot.redirectChain.map((h) => `${h.status} ${h.url}`).join(" -> "),
      "Ensure all redirects target https:// directly without bouncing back to http://.",
      `return 301 https://$host$request_uri;`,
      "nginx"
    );
  } else if (extra?.tlsFailed) {
    pushFix(
      "Security",
      "TLS Certificate / Protocol",
      "TLS certificate or protocol handshake failed validation.",
      "Invalid, expired, self-signed, or weak TLS configuration detected.",
      "Renew your TLS certificate from a trusted CA (e.g. Let's Encrypt), include all hostnames in SAN, and disable TLS 1.0/1.1.",
      `ssl_protocols TLSv1.2 TLSv1.3;\nssl_prefer_server_ciphers off;`,
      "nginx"
    );
  } else if (!secHeaders.metrics.hasHsts) {
    pushFix(
      "Security",
      "Strict-Transport-Security Header",
      "Missing HSTS header on HTTPS site.",
      "Strict-Transport-Security response header was absent.",
      "Enable HSTS with at least 1 year max-age.",
      `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
      "http"
    );
  }

  if (!secHeaders.metrics.hasCsp || !secHeaders.metrics.cspStrict) {
    pushFix(
      "Security",
      "Content-Security-Policy Header",
      "Missing or weak Content-Security-Policy header.",
      "CSP absent or allows unsafe directives.",
      "Deploy a restrictive Content-Security-Policy using nonces or hashes.",
      `Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-RANDOM'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`,
      "http"
    );
  }

  if (!secHeaders.metrics.hasNosniff) {
    pushFix(
      "Security",
      "X-Content-Type-Options Header",
      "Missing X-Content-Type-Options: nosniff header.",
      "X-Content-Type-Options header was absent or malformed.",
      "Send X-Content-Type-Options: nosniff on all responses.",
      `X-Content-Type-Options: nosniff`,
      "http"
    );
  }

  if (extra?.cookieIssues && extra.cookieIssues.length > 0) {
    pushFix(
      "Security",
      "Set-Cookie Attributes",
      "Insecure cookie attributes detected.",
      extra.cookieIssues.join("; "),
      "Add Secure, HttpOnly (for session cookies), and SameSite=Lax or Strict to cookies.",
      `Set-Cookie: session=...; Path=/; Secure; HttpOnly; SameSite=Lax`,
      "http"
    );
  }

  if (extra?.xRobotsNoindex) {
    pushFix(
      "SEO",
      "X-Robots-Tag / Meta Robots",
      "Page is blocked from search indexing (noindex).",
      "noindex or none directive detected in X-Robots-Tag or meta robots.",
      "Remove the noindex directive if this page should appear in search engine results.",
      `X-Robots-Tag: index, follow`,
      "http"
    );
  }

  if (htmlAnalysis.titleLength === 0 && !htmlAnalysis.isJsRenderedShell) {
    pushFix(
      "SEO",
      "<head> <title>",
      "Page is missing a <title> tag.",
      "No non-empty <title> element found.",
      "Add a descriptive, unique <title> (30–60 characters).",
      `<title>Primary Topic & Brand Name</title>`,
      "html"
    );
  }
  if (htmlAnalysis.metaDescriptionLength === 0 && !htmlAnalysis.isJsRenderedShell) {
    pushFix(
      "SEO",
      '<meta name="description">',
      "Page is missing a meta description.",
      'No <meta name="description"> with non-empty content found.',
      "Add a clear, compelling meta description (120–160 characters).",
      `<meta name="description" content="Concise summary of what this page offers and why visitors should click.">`,
      "html"
    );
  }
  if (htmlAnalysis.h1Count === 0 && !htmlAnalysis.isJsRenderedShell) {
    pushFix(
      "SEO",
      "<h1>",
      "Page has no <h1> heading.",
      "0 <h1> elements found in DOM.",
      "Add a single descriptive <h1> heading matching the page's main topic.",
      `<h1>Clear, Descriptive Page Heading</h1>`,
      "html"
    );
  }
  if (htmlAnalysis.imagesMissingAlt > 0) {
    pushFix(
      "Accessibility",
      "<img> alt attributes",
      `${htmlAnalysis.imagesMissingAlt} image(s) are missing an alt attribute.`,
      `${htmlAnalysis.imagesMissingAlt} of ${htmlAnalysis.totalImages} image/map elements lack an alt attribute.`,
      'Add descriptive alt text to informative images and empty alt="" to decorative images.',
      `<img src="/hero.webp" alt="Product dashboard overview">`,
      "html"
    );
  }
  if (htmlAnalysis.formFieldsUnlabeled > 0) {
    pushFix(
      "Accessibility",
      "Form controls",
      `${htmlAnalysis.formFieldsUnlabeled} form field(s) are missing accessible labels.`,
      `${htmlAnalysis.formFieldsUnlabeled} of ${htmlAnalysis.formFieldsTotal} form inputs/selects/textareas lack a <label> or aria-label.`,
      'Associate every input, select, and textarea with a <label for="..."> or aria-label.',
      `<label for="email">Email address</label>\n<input id="email" name="email" type="email">`,
      "html"
    );
  }

  return fixes.slice(0, 8);
}

export interface AuditOptions {
  includePromo?: boolean;
  promoLockReason?: "plan" | "byok_missing";
  includePageSpeed?: boolean;
  pageSpeedLockReason?: "not_confirmed" | "weekly_limit" | "byok_required";
  byok?: { apiKey: string; baseUrl?: string | null; model?: string | null };
  psiByokKey?: string | null;
  cruxByokKey?: string | null;
  crawlMode?: "fast" | "deep" | "max" | "ultra";
  /** Real milestone events. `stage` indexes SCAN_STEPS (0-based) and only moves forward. */
  onProgress?: (step: string, stage?: number) => void;
  /** Allow localhost in local test suites only; false in production. */
  allowLocal?: boolean;
}

function withOverallTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer)) as Promise<T>;
}

function siteTypeLabel(t: SiteContext["siteType"]): string {
  switch (t) {
    case "saas": return "SaaS / Web Application";
    case "ecommerce": return "E-Commerce Store";
    case "blog": return "Blog / Editorial Publication";
    case "docs": return "Documentation / Knowledge Base";
    case "portfolio": return "Portfolio / Personal Site";
    case "marketing": return "Marketing / Business Website";
    default: return "General Website";
  }
}

function buildVerdictAndPromo(host: string, overall: number, categories: CategoryScore[], includePromo: boolean) {
  const sorted = [...categories].sort((a, b) => a.score - b.score);
  const weakest = sorted[0]?.label ?? "Technical Health";
  const strongest = sorted[sorted.length - 1]?.label ?? "Overall Structure";

  const verdict =
    overall >= 8.5
      ? `${host} is in strong shape (${overall.toFixed(1)}/10), led by ${strongest.toLowerCase()} with minor room to polish ${weakest.toLowerCase()}.`
      : overall >= 6.5
        ? `${host} has a solid foundation (${overall.toFixed(1)}/10), with the clearest gains available in ${weakest.toLowerCase()}.`
        : overall >= 4.5
          ? `${host} needs focused improvements (${overall.toFixed(1)}/10) — start with ${weakest.toLowerCase()} to raise trust and visibility.`
          : `${host} has critical gaps (${overall.toFixed(1)}/10) that should be addressed immediately, starting with ${weakest.toLowerCase()}.`;

  const xPost = includePromo
    ? `Just ran a full technical, SEO, and security audit on ${host} with @Audityxe — scored ${overall.toFixed(1)}/10 across messaging, UI/UX, CRO, SEO, brand, and security. Top improvement area: ${weakest}. #webperf #seo #websecurity`
    : "";
  const linkedinPost = includePromo
    ? `Website audit snapshot for ${host}: ${overall.toFixed(1)}/10 overall. Strongest area: ${strongest}. Highest-leverage opportunity: ${weakest}. Every finding is verified directly against live HTTP responses, HTML DOM, TLS, and DNS records.`
    : "";

  const banner: BannerDesign = {
    headline: overall >= 8 ? "Built to perform." : overall >= 6 ? "Solid foundation. Clear upside." : "High-impact fixes ahead.",
    tagline: `${host} scored ${overall.toFixed(1)}/10 — sharpen ${weakest.toLowerCase()} to level up.`,
    accentWord: overall >= 8 ? "perform." : overall >= 6 ? "upside." : "fixes",
    layout: "centered-badge",
  };

  return { verdict, xPost, linkedinPost, banner };
}

export async function runAudit(
  rawUrl: string,
  competitorRawUrl?: string,
  options: AuditOptions = {}
): Promise<AuditResult> {
  if (!rawUrl || !rawUrl.trim()) throw new Error("A URL is required.");
  if (rawUrl.length > MAX_URL_LENGTH) throw new Error("That URL is too long.");
  if (competitorRawUrl && competitorRawUrl.length > MAX_URL_LENGTH) throw new Error("The competitor URL is too long.");

  const includePromo = options.includePromo ?? true;
  const includePageSpeed = options.includePageSpeed ?? true;
  const crawlMode = resolveAuditMode(options.crawlMode);
  const report = (step: string, stage?: number) => {
    try {
      options.onProgress?.(step, stage);
    } catch {
      /* ignore */
    }
  };

  const auditTarget = async (targetRawUrl: string): Promise<{ result: AuditResult; host: string; origin: string; categories: CategoryScore[] }> => {
    const normalizedUrl = normalizeAuditUrl(targetRawUrl, { allowLocal: options.allowLocal });
    const parsed = new URL(normalizedUrl);
    const host = parsed.host;
    const origin = parsed.origin;

    const allowLocal = options.allowLocal ?? false;
    report(`Fetching ${host} and reading HTTP headers & redirect chain…`, 0);
    const snapshot = await fetchPageSnapshot(normalizedUrl, 12000, allowLocal);
    if (snapshot.error && snapshot.statusCode === 0) {
      throw new Error(`Failed to fetch ${host}: ${snapshot.error}`);
    }

    const html = snapshot.html;
    const finalParsed = new URL(snapshot.finalUrl);
    const finalHost = finalParsed.hostname;
    const isHomepage = finalParsed.pathname === "/" || finalParsed.pathname === "";

    report(`Page fetched (${snapshot.ttfbMs}ms TTFB) — running security, TLS, DNS, SEO, and DOM audits…`, 1);
    const htmlAnalysis = analyzeHtmlStructureAndContent(html, snapshot.headers["x-robots-tag"] || null);
    const siteContextPrelim = detectSiteContext(snapshot.finalUrl, html, isHomepage);

    const robotsTxtPromise = (async () => {
      try {
        const r = await fetchSafe(`${origin}/robots.txt`, { method: "GET", timeoutMs: 4000, allowLocal });
        if (!r.ok) return null;
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        const txt = await r.text().catch(() => "");
        if (ct.includes("text/html") && !/user-agent\s*:/i.test(txt)) return null;
        if (/<html[\s>]|<!doctype html/i.test(txt) && !/user-agent\s*:/i.test(txt)) return null;
        return txt;
      } catch {
        return null;
      }
    })();

    const [
      corsProbe,
      legalPresence,
      tlsRes,
      dnsSecRes,
      emailAuthRes,
      pageSpeed,
      crux,
      securityBundle,
      technicalBundle,
      robotsTxt,
    ] = await Promise.all([
      probeActiveCors(snapshot.finalUrl, 4000, allowLocal),
      probeLegalPages(snapshot.finalUrl, html, allowLocal),
      buildTlsModule(snapshot.finalUrl, finalHost),
      buildDnsSecurityModule(finalHost),
      buildEmailAuthModule(finalHost),
      includePageSpeed
        ? fetchPageSpeedInsights(snapshot.finalUrl, options.psiByokKey)
        : Promise.resolve({ ...EMPTY_PAGESPEED_SUMMARY, attempted: false }),
      fetchCruxSummary(snapshot.finalUrl, options.cruxByokKey ?? options.psiByokKey),
      buildSecurityModule(snapshot, siteContextPrelim, undefined, allowLocal),
      buildTechnicalAndSeoModules(snapshot.finalUrl, html, htmlAnalysis, crawlMode, allowLocal),
      robotsTxtPromise,
    ]);
    report(`Security, TLS, DNS, email, SEO and DOM audits finished.`, 2);

    const { module: siteContextMod, context: siteContext } = buildSiteContextModule(
      snapshot.finalUrl,
      html,
      isHomepage,
      legalPresence
    );

    const { modules: deepModules, robotsAiCrawlers } = buildDeepSignalModules(
      html,
      snapshot.finalUrl,
      snapshot.headers,
      robotsTxt,
      technicalBundle.auxiliary,
      {
        htmlSizeBytes: snapshot.htmlSizeBytes ?? Buffer.byteLength(html, "utf8"),
        contentEncoding: snapshot.contentEncoding ?? snapshot.headers["content-encoding"] ?? null,
        transferEncoding: snapshot.transferEncoding ?? snapshot.headers["transfer-encoding"] ?? null,
        altSvc: snapshot.altSvc ?? snapshot.headers["alt-svc"] ?? null,
      }
    );

    const pageSpeedMod = includePageSpeed && pageSpeed.attempted ? buildPageSpeedModule(pageSpeed) : null;
    const cruxMod = buildCruxModule(crux);

    const modules: AuditModule[] = [
      securityBundle.module,
      tlsRes.module,
      dnsSecRes.module,
      emailAuthRes.module,
      siteContextMod,
      ...technicalBundle.modules,
      ...deepModules,
    ];
    if (pageSpeedMod) modules.push(pageSpeedMod);
    if (cruxMod) modules.push(cruxMod);

    const aeoBlockedCount = robotsAiCrawlers.blockedCrawlers.length;
    const { categories, overall } = deriveCategoriesAndOverall({
      snapshot,
      htmlAnalysis: securityBundle.htmlAnalysis,
      secHeaders: securityBundle.secHeaders,
      siteContext,
      modules,
      aeoBlockedCount,
      lighthousePerfScore: pageSpeed.fetched ? pageSpeed.performanceScore : null,
      lighthouseA11yScore: pageSpeed.fetched ? pageSpeed.accessibilityScore : null,
      lighthouseSeoScore: pageSpeed.fetched ? pageSpeed.seoScore : null,
      lighthouseDesktopPerfScore: pageSpeed.fetched ? pageSpeed.desktopPerformanceScore ?? null : null,
    });
    report(`Category scores calculated: overall ${overall}/10.`, 3);

    const baseFixes = buildFixesFromSnapshot(snapshot, securityBundle.htmlAnalysis, securityBundle.secHeaders, {
      tlsFailed: tlsRes.module.status === "critical" || tlsRes.module.status === "warning",
      cookieIssues: securityBundle.cookieIssues,
      xRobotsNoindex: securityBundle.htmlAnalysis.isNoindex,
    });
    const extraFixes: FixItem[] = [];
    if (dnsSecRes.dnsSec.possibleDanglingCname) {
      extraFixes.push({
        id: "fix-dns-takeover",
        category: "Security",
        target: "DNS CNAME Record",
        problem: "Dangling CNAME / unclaimed subdomain takeover risk.",
        evidence: dnsSecRes.dnsSec.cnameChain.join(" -> "),
        fix: "Remove the dangling CNAME record or claim the referenced hosting resource.",
        snippet: `; Remove dangling CNAME for ${finalHost}`,
        language: "dns",
      });
    }
    if (!emailAuthRes.emailAuth.isPlatformSubdomain && (!emailAuthRes.emailAuth.hasDmarc || emailAuthRes.emailAuth.dmarcPolicy === "none")) {
      extraFixes.push({
        id: "fix-email-dmarc",
        category: "Security",
        target: `_dmarc.${emailAuthRes.emailAuth.checkedDomain}`,
        problem: !emailAuthRes.emailAuth.hasDmarc ? "Missing DMARC email authentication record." : "DMARC policy is monitoring-only (p=none).",
        evidence: emailAuthRes.emailAuth.dmarcRecord || `No _dmarc.${emailAuthRes.emailAuth.checkedDomain} record`,
        fix: "Publish an enforced DMARC TXT record to prevent domain spoofing.",
        snippet: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${emailAuthRes.emailAuth.checkedDomain}; pct=100`,
        language: "dns",
      });
    }
    const fixes = [...baseFixes, ...extraFixes].slice(0, 8);
    report(`Exact code fixes generated (${fixes.length}).`, 4);

    report(`Writing the verdict and social banner…`, 5);
    const promo = buildVerdictAndPromo(host, overall, categories, includePromo);

    if (includePromo && options.byok) {
      try {
        const aiPromo = await generateJsonForTask<{ xPost?: string; linkedinPost?: string; headline?: string; tagline?: string; accentWord?: string }>(
          "PROMO",
          `Write concise, accurate, non-hype promotional copy for auditing ${host} which scored ${overall}/10 across categories: ${categories.map((c) => `${c.label}: ${c.score}`).join(", ")}. Return JSON with keys xPost, linkedinPost, headline, tagline, accentWord.`,
          { byok: options.byok, temperature: 0.7, timeoutMs: 12000 }
        );
        if (aiPromo) {
          if (aiPromo.xPost) promo.xPost = aiPromo.xPost;
          if (aiPromo.linkedinPost) promo.linkedinPost = aiPromo.linkedinPost;
          if (aiPromo.headline) promo.banner.headline = aiPromo.headline;
          if (aiPromo.tagline) promo.banner.tagline = aiPromo.tagline;
          if (aiPromo.accentWord) promo.banner.accentWord = aiPromo.accentWord;
        }
      } catch {
        /* deterministic fallback preserved */
      }
    }

    const siteContextReasons: string[] = [];
    if (siteContext.isCommercial) siteContextReasons.push("Commercial/pricing signals detected");
    if (siteContext.isLoginPage) siteContextReasons.push("Authentication form detected");
    if (siteContext.isBlogOrContent) siteContextReasons.push("Article/content structure detected");
    if (siteContext.hasTrackingScripts) siteContextReasons.push("Analytics/tracking scripts detected");
    if (siteContextReasons.length === 0) siteContextReasons.push(`Classified as ${siteContext.siteType} (${siteContext.siteTypeConfidence} confidence)`);

    const result: AuditResult = {
      url: host,
      overall,
      verdict: promo.verdict,
      categories,
      fixes,
      crawlMode,
      securityGrade: securityBundle.secHeaders.grade,
      xPost: promo.xPost,
      linkedinPost: promo.linkedinPost,
      siteContext: {
        siteType: siteContext.siteType,
        label: siteTypeLabel(siteContext.siteType),
        reasons: siteContextReasons,
        confidence: siteContext.siteTypeConfidence as SiteTypeConfidence,
      },
      scoringMethodology:
        `Overall (${overall.toFixed(1)}/10) is the average of the 6 category scores (0–10 scale), directly incorporating deep-audit module findings (security posture, TLS, DNS, email auth, accessibility, SEO, crawl health, and Lighthouse when enabled). ` +
        `Module scores apply severity-weighted deductions (critical > high > medium > low); unverifiable checks (such as DNS timeouts or blocked probes) are excluded from penalties rather than reported as confirmed failures, and any confirmed critical security exposure caps the overall score at 5.0.`,
      banner: promo.banner,
      modules,
      pageSpeed,
      crux,
      promoLocked: !includePromo,
      promoLockReason: !includePromo ? options.promoLockReason ?? "plan" : undefined,
      pageSpeedLocked: !includePageSpeed,
      pageSpeedLockReason: !includePageSpeed ? options.pageSpeedLockReason ?? "not_confirmed" : undefined,
    };

    return { result, host, origin, categories };
  };

  const hasCompetitor = !!(competitorRawUrl && competitorRawUrl.trim());
  const wantsPsi = !!options.includePageSpeed;
  const modeTimeouts = {
    fast: { base: 30000, comp: 60000, psi: 82000, compPsi: 88000 },
    deep: { base: 60000, comp: 75000, psi: 85000, compPsi: 88000 },
    max: { base: 90000, comp: 105000, psi: 115000, compPsi: 120000 },
    ultra: { base: 150000, comp: 165000, psi: 175000, compPsi: 180000 },
  }[crawlMode];
  const overallTimeoutMs = hasCompetitor && wantsPsi
    ? modeTimeouts.compPsi
    : wantsPsi
      ? modeTimeouts.psi
      : hasCompetitor
        ? modeTimeouts.comp
        : modeTimeouts.base;

  return withOverallTimeout(
    (async () => {
      const primary = await auditTarget(rawUrl);

      let competitor: AuditResult["competitor"] = undefined;
      if (competitorRawUrl && competitorRawUrl.trim()) {
        try {
          report(`Auditing competitor ${competitorRawUrl}…`);
          const comp = await auditTarget(competitorRawUrl);
          const summary: string[] = [];
          primary.categories.forEach((c) => {
            const other = comp.categories.find((cc) => cc.key === c.key);
            if (!other) return;
            const diff = Math.round((c.score - other.score) * 10) / 10;
            if (Math.abs(diff) >= 0.4) {
              summary.push(
                diff > 0
                  ? `You win on ${c.label} (+${diff.toFixed(1)})`
                  : `${comp.host} wins on ${c.label} (${diff.toFixed(1)})`
              );
            }
          });
          competitor = {
            url: comp.host,
            overall: comp.result.overall,
            categories: comp.categories,
            summary,
            error: null,
          };
        } catch (err) {
          competitor = {
            url: competitorRawUrl.trim(),
            overall: 0,
            categories: [],
            summary: [],
            error: err instanceof Error ? err.message : "Failed to audit competitor URL.",
          };
        }
      }

      return {
        ...primary.result,
        competitor,
      };
    })(),
    overallTimeoutMs,
    "This audit took too long overall and was stopped. Please try again — some sites are slower to fully analyze than others."
  );
}

export { detectSiteContext, SsrfBlockedError };
