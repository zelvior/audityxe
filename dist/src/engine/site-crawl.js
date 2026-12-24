"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.isJsRenderedShellHtml = isJsRenderedShellHtml;
exports.isGenuineThinContent = isGenuineThinContent;
exports.crawlSite = crawlSite;
exports.crawlSiteMax = crawlSiteMax;
const html_parse_1 = require("./html-parse");
const url_safety_1 = require("./url-safety");
const NON_HTML_ASSET_RE = /\.(?:pdf|zip|tar|gz|rar|7z|png|jpe?g|gif|webp|avif|svg|ico|mp3|mp4|webm|mov|avi|woff2?|ttf|eot|css|js|mjs|json|xml|txt|csv|docx?|xlsx?)(?:[?#]|$)/i;
function isJsRenderedShellHtml(html, wordCount) {
    if (wordCount >= 120)
        return false;
    return (/<div[^>]+id=["'](?:root|app|__next|___gatsby|nuxt|svelte)["']/i.test(html) ||
        /<script[^>]+src=["'][^"']*\/_next\//i.test(html) ||
        /(?:You need to enable JavaScript|enable JavaScript to run this app)/i.test(html));
}
function isGenuineThinContent(html, wordCount) {
    if (wordCount >= 150)
        return false;
    // Do not falsely flag a known JS-rendered SPA shell as "thin content" when
    // the actual content renders client-side via React/Next/Vue/Svelte.
    if (isJsRenderedShellHtml(html, wordCount))
        return false;
    return true;
}
function normalizeCrawlUrl(rawUrl, originHost, baseUrl) {
    try {
        const u = new URL(rawUrl, baseUrl);
        if (u.protocol !== "http:" && u.protocol !== "https:")
            return null;
        if (u.hostname !== originHost)
            return null;
        u.hash = "";
        const clean = u.toString();
        if (NON_HTML_ASSET_RE.test(clean))
            return null;
        return clean;
    }
    catch {
        return null;
    }
}
async function fetchRobotsAndSitemaps(origin, timeoutMs = 4500, allowLocal = false) {
    let robotsTxtFetched = false;
    let robotsTxt = null;
    const sitemapUrls = [];
    try {
        const res = await (0, url_safety_1.fetchSafe)(`${origin}/robots.txt`, { method: "GET", timeoutMs, allowLocal });
        if (res.ok) {
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            const text = await res.text().catch(() => "");
            if (!(0, html_parse_1.looksLikeHtmlResponse)(ct) && !/<html[\s>]|<!doctype html/i.test(text)) {
                robotsTxtFetched = true;
                robotsTxt = text;
                const parsed = (0, html_parse_1.evaluateRobotsTxt)(text, "*");
                sitemapUrls.push(...parsed.sitemaps);
            }
        }
    }
    catch {
        /* ignore */
    }
    if (sitemapUrls.length === 0) {
        sitemapUrls.push(`${origin}/sitemap.xml`);
    }
    const discoveredFromSitemaps = [];
    for (const rawSmUrl of sitemapUrls.slice(0, 3)) {
        try {
            const smUrl = new URL(rawSmUrl, origin).toString();
            const res = await (0, url_safety_1.fetchSafe)(smUrl, { method: "GET", timeoutMs, allowLocal });
            if (!res.ok)
                continue;
            const xml = await res.text().catch(() => "");
            if (!/<(?:urlset|sitemapindex)\b/i.test(xml))
                continue;
            // Handle sitemap index -> child sitemaps (up to 2)
            const childSitemaps = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)]
                .map((m) => m[1].trim())
                .filter((u) => /\.xml(?:$|\?)/i.test(u) && u !== smUrl);
            if (/<sitemapindex\b/i.test(xml) && childSitemaps.length > 0) {
                for (const child of childSitemaps.slice(0, 2)) {
                    try {
                        const cRes = await (0, url_safety_1.fetchSafe)(child, { method: "GET", timeoutMs, allowLocal });
                        if (!cRes.ok)
                            continue;
                        const cXml = await cRes.text().catch(() => "");
                        for (const m of cXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
                            discoveredFromSitemaps.push(m[1].trim());
                        }
                    }
                    catch {
                        /* ignore */
                    }
                }
            }
            else {
                for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
                    discoveredFromSitemaps.push(m[1].trim());
                }
            }
        }
        catch {
            /* ignore */
        }
    }
    const parsedRobots = robotsTxt ? (0, html_parse_1.evaluateRobotsTxt)(robotsTxt, "*") : { disallowRules: [] };
    return {
        robotsTxtFetched,
        robotsTxt,
        disallowRules: parsedRobots.disallowRules,
        sitemapUrls: discoveredFromSitemaps,
    };
}
async function crawlSite(startUrl, options = {}) {
    const pageLimit = options.pageLimit ?? 15;
    const timeoutMs = options.timeoutMs ?? 5000;
    const concurrency = options.concurrency ?? 4;
    const allowLocal = options.allowLocal ?? false;
    const startParsed = new URL(startUrl);
    const origin = startParsed.origin;
    const originHost = startParsed.hostname;
    const { robotsTxtFetched, robotsTxt, disallowRules: robotsDisallowRules, sitemapUrls: rawSitemapUrls } = await fetchRobotsAndSitemaps(origin, timeoutMs, allowLocal);
    const validSitemapUrls = [];
    const sitemapSet = new Set();
    for (const raw of rawSitemapUrls) {
        const norm = normalizeCrawlUrl(raw, originHost, origin);
        if (norm && !sitemapSet.has(norm)) {
            sitemapSet.add(norm);
            validSitemapUrls.push(norm);
        }
    }
    const visited = new Set();
    const discoveredViaLink = new Set();
    const queue = [
        { url: startUrl, discoveredVia: "seed" },
    ];
    const enqueued = new Set([startUrl]);
    // Enqueue same-origin sitemap seeds into the crawl frontier (not orphaned/unused!)
    for (const smUrl of validSitemapUrls.slice(0, Math.max(pageLimit * 2, 20))) {
        if (!enqueued.has(smUrl)) {
            enqueued.add(smUrl);
            queue.push({ url: smUrl, discoveredVia: "sitemap" });
        }
    }
    const pages = [];
    let pageLimitReached = false;
    while (queue.length > 0 && pages.length < pageLimit) {
        const batch = [];
        while (queue.length > 0 && batch.length < concurrency && pages.length + batch.length < pageLimit) {
            const next = queue.shift();
            if (visited.has(next.url))
                continue;
            // Respect robots.txt disallow rules (RFC 9309) for non-seed URLs
            if (next.discoveredVia !== "seed" && robotsTxt) {
                try {
                    const p = new URL(next.url).pathname;
                    const evalRes = (0, html_parse_1.evaluateRobotsTxt)(robotsTxt, "*");
                    // Check if disallowed using isRobotsPathDisallowed helper imported below
                    if (evalRes.disallowRules.length > 0) {
                        const { isRobotsPathDisallowed } = await Promise.resolve().then(() => __importStar(require("./html-parse")));
                        if (isRobotsPathDisallowed(p, evalRes))
                            continue;
                    }
                }
                catch {
                    /* ignore */
                }
            }
            visited.add(next.url);
            batch.push(next);
        }
        if (batch.length === 0)
            break;
        const batchResults = await Promise.all(batch.map(async (item) => {
            try {
                const res = await (0, url_safety_1.fetchSafe)(item.url, { method: "GET", timeoutMs, allowLocal });
                const statusCode = res.status;
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                if (!res.ok) {
                    return {
                        url: item.url,
                        statusCode,
                        error: `HTTP ${statusCode}`,
                        title: null,
                        metaDescription: null,
                        h1Count: 0,
                        h1Text: null,
                        wordCount: 0,
                        isThinContent: false,
                        isJsRenderedShell: false,
                        hasDoctype: false,
                        isNoindex: false,
                        canonicalUrl: null,
                        internalLinkCount: 0,
                        brokenInternalLinks: [],
                        missingAltCount: 0,
                        discoveredVia: item.discoveredVia,
                    };
                }
                const xRobots = res.headers.get("x-robots-tag");
                // Non-HTML 200 (e.g. sitemap/feed/plaintext) — do not falsely flag as thin/missing title/broken!
                if (ct && !(0, html_parse_1.looksLikeHtmlResponse)(ct)) {
                    await res.body?.cancel().catch(() => { });
                    return {
                        url: item.url,
                        statusCode,
                        error: null,
                        title: null,
                        metaDescription: null,
                        h1Count: 0,
                        h1Text: null,
                        wordCount: 0,
                        isThinContent: false,
                        isJsRenderedShell: false,
                        hasDoctype: true,
                        isNoindex: false,
                        canonicalUrl: null,
                        internalLinkCount: 0,
                        brokenInternalLinks: [],
                        missingAltCount: 0,
                        discoveredVia: item.discoveredVia,
                    };
                }
                const html = await res.text().catch(() => "");
                const doc = (0, html_parse_1.parseHtmlDocument)(html, item.url);
                const { $ } = doc;
                const title = $("title").first().text().trim() || null;
                const metaDescription = doc.getMetaByName("description");
                const h1s = $("h1");
                const h1Count = h1s.length;
                const h1Text = h1s.first().text().trim() || null;
                const visibleText = doc.visibleBodyText;
                const wordCount = visibleText ? visibleText.split(/\s+/).length : 0;
                const jsShell = isJsRenderedShellHtml(html, wordCount);
                const isThinContent = isGenuineThinContent(html, wordCount);
                const metaRobots = [doc.getMetaByName("robots"), doc.getMetaByName("googlebot")].filter(Boolean).join(", ") || null;
                const isNoindex = (0, html_parse_1.hasNoindexDirective)(metaRobots, xRobots);
                const canonicalUrl = doc.getLinkByRel("canonical");
                let missingAltCount = 0;
                $("img").each((_, el) => {
                    if ($(el).attr("alt") === undefined)
                        missingAltCount++;
                });
                const effectiveBase = doc.effectiveBaseUrl || item.url;
                const pageInternalLinks = new Set();
                $("a[href]").each((_, el) => {
                    const href = ($(el).attr("href") || "").trim();
                    if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript|data):/i.test(href))
                        return;
                    const norm = normalizeCrawlUrl(href, originHost, effectiveBase);
                    if (norm) {
                        pageInternalLinks.add(norm);
                        discoveredViaLink.add(norm);
                        if (!enqueued.has(norm) && !visited.has(norm)) {
                            enqueued.add(norm);
                            queue.push({ url: norm, discoveredVia: "link" });
                        }
                    }
                });
                return {
                    url: item.url,
                    statusCode,
                    error: null,
                    title,
                    metaDescription,
                    h1Count,
                    h1Text,
                    wordCount,
                    isThinContent,
                    isJsRenderedShell: jsShell,
                    hasDoctype: /<!doctype\s+html\b/i.test(html.slice(0, 4096)),
                    isNoindex,
                    canonicalUrl,
                    internalLinkCount: pageInternalLinks.size,
                    brokenInternalLinks: [],
                    missingAltCount,
                    discoveredVia: item.discoveredVia,
                };
            }
            catch (err) {
                return {
                    url: item.url,
                    statusCode: null,
                    error: err instanceof Error ? err.message : "Fetch failed",
                    title: null,
                    metaDescription: null,
                    h1Count: 0,
                    h1Text: null,
                    wordCount: 0,
                    isThinContent: false,
                    isJsRenderedShell: false,
                    hasDoctype: false,
                    isNoindex: false,
                    canonicalUrl: null,
                    internalLinkCount: 0,
                    brokenInternalLinks: [],
                    missingAltCount: 0,
                    discoveredVia: item.discoveredVia,
                };
            }
        }));
        pages.push(...batchResults);
        if (queue.length > 0 && pages.length >= pageLimit) {
            pageLimitReached = true;
        }
    }
    const htmlPages = pages.filter((p) => !p.error && p.statusCode === 200 && (p.title !== null || p.h1Count > 0 || p.wordCount > 0 || p.isJsRenderedShell));
    const titleMap = new Map();
    const descMap = new Map();
    for (const p of htmlPages) {
        if (p.title) {
            const k = p.title.toLowerCase();
            titleMap.set(k, [...(titleMap.get(k) || []), p.url]);
        }
        if (p.metaDescription) {
            const k = p.metaDescription.toLowerCase();
            descMap.set(k, [...(descMap.get(k) || []), p.url]);
        }
    }
    const duplicateTitles = [...titleMap.entries()]
        .filter(([, urls]) => urls.length > 1)
        .map(([title, urls]) => ({ title, urls }));
    const duplicateMetaDescriptions = [...descMap.entries()]
        .filter(([, urls]) => urls.length > 1)
        .map(([description, urls]) => ({ description, urls }));
    // Fix orphan FP: ONLY flag sitemap URLs that were NEVER linked by ANY crawled page
    // AND only when we actually crawled enough pages (or weren't capped before discovering linking hubs).
    // If a sitemap URL was discoveredViaLink on a page we DID crawl, it is NOT an orphan!
    const orphanSitemapUrls = validSitemapUrls.length > 0 && (!pageLimitReached || pages.length >= pageLimit)
        ? validSitemapUrls.filter((u) => !discoveredViaLink.has(u) && !htmlPages.some((p) => p.url === u && p.discoveredVia === "seed")).slice(0, 10)
        : [];
    return {
        crawledCount: pages.length,
        discoveredCount: enqueued.size,
        pageLimitReached,
        robotsTxtFetched,
        robotsDisallowRules,
        sitemapUrlsFound: validSitemapUrls.length,
        pages,
        brokenInternalLinksTotal: 0,
        orphanSitemapUrls,
        duplicateTitles,
        duplicateMetaDescriptions,
        missingTitleCount: htmlPages.filter((p) => !p.title && !p.isJsRenderedShell).length,
        missingMetaDescriptionCount: htmlPages.filter((p) => !p.metaDescription && !p.isJsRenderedShell).length,
        missingH1Count: htmlPages.filter((p) => p.h1Count === 0 && !p.isJsRenderedShell).length,
        multipleH1Count: htmlPages.filter((p) => p.h1Count > 1).length,
        thinContentCount: htmlPages.filter((p) => p.isThinContent).length,
        noindexCount: htmlPages.filter((p) => p.isNoindex).length,
        httpErrorPagesCount: pages.filter((p) => p.statusCode !== null && p.statusCode >= 400).length,
    };
}
async function crawlSiteMax(startUrl, options = {}) {
    const effectiveLimit = options.pageLimit ?? options.budget ?? 40;
    const result = await crawlSite(startUrl, {
        pageLimit: effectiveLimit,
        timeoutMs: options.timeoutMs ?? 4500,
        concurrency: options.concurrency ?? 6,
    });
    const sitemapSeedsEnqueued = result.pages.filter((p) => p.discoveredVia === "sitemap").length;
    return { ...result, sitemapSeedsEnqueued };
}
