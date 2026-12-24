"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.crawlSiteMax = crawlSiteMax;
const html_parse_1 = require("./html-parse");
const url_safety_1 = require("./url-safety");
const site_crawl_1 = require("./site-crawl");
const NON_HTML_ASSET_RE = /\.(?:pdf|zip|tar|gz|rar|7z|png|jpe?g|gif|webp|avif|svg|ico|mp3|mp4|webm|mov|avi|woff2?|ttf|eot|css|js|mjs|json|xml|txt|csv|docx?|xlsx?)(?:[?#]|$)/i;
function normalizeSameOriginUrl(raw, originHost, baseUrl) {
    try {
        const u = new URL(raw, baseUrl);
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
async function verifyLinks(urls, timeoutMs, allowLocal = false) {
    const broken = [];
    await Promise.all(urls.slice(0, 12).map(async (targetUrl) => {
        if (NON_HTML_ASSET_RE.test(targetUrl))
            return;
        try {
            let res = await (0, url_safety_1.fetchSafe)(targetUrl, { method: "HEAD", timeoutMs, allowLocal });
            if (!res.ok && (res.status === 404 || res.status === 405 || res.status === 403 || res.status === 501)) {
                res = await (0, url_safety_1.fetchSafe)(targetUrl, { method: "GET", timeoutMs, allowLocal });
            }
            else {
                await res.body?.cancel().catch(() => { });
            }
            if (res.ok || [400, 401, 403, 405, 408, 429, 503].includes(res.status)) {
                await res.body?.cancel().catch(() => { });
                return;
            }
            if (res.status === 404 || res.status === 410 || res.status >= 500) {
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                if (!ct || (0, html_parse_1.looksLikeHtmlResponse)(ct)) {
                    broken.push({
                        url: targetUrl,
                        statusCode: res.status,
                        label: res.status === 404 ? "404 Not Found" : res.status === 410 ? "410 Gone" : `${res.status} Server Error`,
                    });
                }
            }
            else {
                await res.body?.cancel().catch(() => { });
            }
        }
        catch {
            /* ignore */
        }
    }));
    return broken;
}
async function crawlSiteMax(startUrl, options = {}) {
    const isUltra = options.mode === "ultra";
    const pageLimit = options.pageLimit ?? options.budget ?? (isUltra ? 100 : 50);
    const timeoutMs = options.timeoutMs ?? (isUltra ? 6000 : 4000);
    const concurrency = options.concurrency ?? (isUltra ? 12 : 6);
    const maxDepth = options.maxDepth ?? (isUltra ? 8 : 5);
    const retries = options.retries ?? (isUltra ? 3 : 1);
    const allowLocal = options.allowLocal ?? false;
    const startParsed = new URL(startUrl);
    const origin = startParsed.origin;
    const originHost = startParsed.hostname;
    // RFC 9309 robots.txt evaluation
    let robotsTxtFetched = false;
    let robotsRules = null;
    let robotsDisallowRules = [];
    const sitemapUrlsFromRobots = [];
    try {
        const rRes = await (0, url_safety_1.fetchSafe)(`${origin}/robots.txt`, { method: "GET", timeoutMs, allowLocal });
        if (rRes.ok) {
            const ct = (rRes.headers.get("content-type") || "").toLowerCase();
            const txt = await rRes.text().catch(() => "");
            if (!(0, html_parse_1.looksLikeHtmlResponse)(ct) && !/<html[\s>]|<!doctype html/i.test(txt)) {
                robotsTxtFetched = true;
                robotsRules = (0, html_parse_1.evaluateRobotsTxt)(txt, "AudityxeBot");
                robotsDisallowRules = robotsRules.disallowRules;
                sitemapUrlsFromRobots.push(...robotsRules.sitemaps);
            }
        }
    }
    catch {
        /* ignore */
    }
    // Discover sitemap URLs (following sitemapindex up to 2 child sitemaps)
    const sitemapLocs = sitemapUrlsFromRobots.length > 0 ? sitemapUrlsFromRobots : [`${origin}/sitemap.xml`];
    const validSitemapUrls = [];
    const sitemapSet = new Set();
    for (const rawSmUrl of sitemapLocs.slice(0, 3)) {
        try {
            const smUrl = new URL(rawSmUrl, origin).toString();
            const smRes = await (0, url_safety_1.fetchSafe)(smUrl, { method: "GET", timeoutMs, allowLocal });
            if (!smRes.ok)
                continue;
            const xml = await smRes.text().catch(() => "");
            if (!/<(?:urlset|sitemapindex)\b/i.test(xml))
                continue;
            const addLocs = (rawXml) => {
                for (const m of rawXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
                    const norm = normalizeSameOriginUrl(m[1].trim(), originHost, origin);
                    if (norm && !sitemapSet.has(norm)) {
                        sitemapSet.add(norm);
                        validSitemapUrls.push(norm);
                    }
                }
            };
            if (/<sitemapindex\b/i.test(xml)) {
                const children = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].trim());
                for (const child of children.slice(0, 2)) {
                    try {
                        const cRes = await (0, url_safety_1.fetchSafe)(child, { method: "GET", timeoutMs, allowLocal });
                        if (cRes.ok)
                            addLocs(await cRes.text().catch(() => ""));
                    }
                    catch {
                        /* ignore */
                    }
                }
            }
            else {
                addLocs(xml);
            }
        }
        catch {
            /* ignore */
        }
    }
    const visited = new Set();
    const discoveredViaLink = new Set();
    const queue = [
        { url: startUrl, discoveredVia: "seed", depth: 0 },
    ];
    const enqueued = new Set([startUrl]);
    // Fix FN: Actually enqueue sitemapSeeds into the frontier (was previously parsed & never enqueued!)
    for (const sm of validSitemapUrls.slice(0, pageLimit * 2)) {
        if (!enqueued.has(sm)) {
            enqueued.add(sm);
            queue.push({ url: sm, discoveredVia: "sitemap", depth: 1 });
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
            if (next.discoveredVia !== "seed" && robotsRules) {
                try {
                    if ((0, html_parse_1.isRobotsPathDisallowed)(new URL(next.url).pathname, robotsRules))
                        continue;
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
        const batchRes = await Promise.all(batch.map(async (item) => {
            const t0 = Date.now();
            try {
                let res = null;
                for (let attempt = 0; attempt <= retries; attempt++) {
                    try {
                        res = await (0, url_safety_1.fetchSafe)(item.url, { method: "GET", timeoutMs, allowLocal });
                        if (res.status < 500 && res.status !== 429)
                            break;
                        if (attempt < retries) {
                            await res.body?.cancel().catch(() => { });
                            await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
                            res = null;
                        }
                    }
                    catch (fetchErr) {
                        if (attempt >= retries)
                            throw fetchErr;
                        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
                    }
                }
                if (!res)
                    throw new Error("Fetch failed after retries");
                const loadTimeMs = Date.now() - t0;
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                if (!res.ok || (ct && !(0, html_parse_1.looksLikeHtmlResponse)(ct))) {
                    await res.body?.cancel().catch(() => { });
                    return {
                        url: item.url,
                        statusCode: res.status,
                        title: null,
                        metaDescription: null,
                        h1Count: 0,
                        wordCount: 0,
                        isThinContent: false,
                        isJsRenderedShell: false,
                        isNoindex: false,
                        canonicalUrl: null,
                        internalLinkCount: 0,
                        brokenInternalLinks: [],
                        missingAltCount: 0,
                        discoveredVia: item.discoveredVia,
                        loadTimeMs,
                        error: !res.ok ? `HTTP ${res.status}` : null,
                    };
                }
                const html = await res.text().catch(() => "");
                const doc = (0, html_parse_1.parseHtmlDocument)(html, item.url);
                const { $ } = doc;
                const title = $("title").first().text().trim() || null;
                const metaDescription = doc.getMetaByName("description");
                const h1Count = $("h1").length;
                const text = doc.visibleBodyText;
                const wordCount = text ? text.split(/\s+/).length : 0;
                const jsShell = (0, site_crawl_1.isJsRenderedShellHtml)(html, wordCount);
                const isThinContent = (0, site_crawl_1.isGenuineThinContent)(html, wordCount);
                const metaRobots = [doc.getMetaByName("robots"), doc.getMetaByName("googlebot")].filter(Boolean).join(", ") || null;
                const isNoindex = (0, html_parse_1.hasNoindexDirective)(metaRobots, res.headers.get("x-robots-tag"));
                const canonicalUrl = doc.getLinkByRel("canonical");
                let missingAltCount = 0;
                $("img").each((_, el) => {
                    if ($(el).attr("alt") === undefined)
                        missingAltCount++;
                });
                const effectiveBase = doc.effectiveBaseUrl || item.url;
                const internalLinks = [];
                const seenLocal = new Set();
                $("a[href]").each((_, el) => {
                    const href = ($(el).attr("href") || "").trim();
                    if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript|data):/i.test(href))
                        return;
                    const norm = normalizeSameOriginUrl(href, originHost, effectiveBase);
                    if (norm && !seenLocal.has(norm)) {
                        seenLocal.add(norm);
                        internalLinks.push(norm);
                        discoveredViaLink.add(norm);
                        if (!enqueued.has(norm) && !visited.has(norm) && item.depth + 1 <= maxDepth) {
                            enqueued.add(norm);
                            queue.push({ url: norm, discoveredVia: "link", depth: item.depth + 1 });
                        }
                    }
                });
                const brokenInternalLinks = await verifyLinks(internalLinks.slice(0, 8), timeoutMs, allowLocal);
                return {
                    url: item.url,
                    statusCode: res.status,
                    title,
                    metaDescription,
                    h1Count,
                    wordCount,
                    isThinContent,
                    isJsRenderedShell: jsShell,
                    isNoindex,
                    canonicalUrl,
                    internalLinkCount: internalLinks.length,
                    brokenInternalLinks,
                    missingAltCount,
                    discoveredVia: item.discoveredVia,
                    loadTimeMs,
                    error: null,
                };
            }
            catch (err) {
                return {
                    url: item.url,
                    statusCode: null,
                    title: null,
                    metaDescription: null,
                    h1Count: 0,
                    wordCount: 0,
                    isThinContent: false,
                    isJsRenderedShell: false,
                    isNoindex: false,
                    canonicalUrl: null,
                    internalLinkCount: 0,
                    brokenInternalLinks: [],
                    missingAltCount: 0,
                    discoveredVia: item.discoveredVia,
                    loadTimeMs: Date.now() - t0,
                    error: err instanceof Error ? err.message : "Fetch failed",
                };
            }
        }));
        pages.push(...batchRes);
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
    // Fix orphan FP: only flag sitemap URLs not linked by any crawled HTML page when crawl wasn't cut off prematurely
    const orphanUrls = validSitemapUrls.length > 0 && (!pageLimitReached || pages.length >= pageLimit)
        ? validSitemapUrls.filter((u) => !discoveredViaLink.has(u) && !htmlPages.some((p) => p.url === u && p.discoveredVia === "seed")).slice(0, 10)
        : [];
    return {
        crawledCount: pages.length,
        discoveredCount: enqueued.size,
        pageLimitReached,
        robotsTxtFetched,
        robotsDisallowRules,
        sitemapUrlsFound: validSitemapUrls.length,
        sitemapSeedsCrawled: pages.filter((p) => p.discoveredVia === "sitemap").length,
        pages,
        brokenLinksTotal: pages.reduce((sum, p) => sum + p.brokenInternalLinks.length, 0),
        orphanUrls,
        duplicateTitles: [...titleMap.entries()].filter(([, urls]) => urls.length > 1).map(([title, urls]) => ({ title, urls })),
        duplicateDescriptions: [...descMap.entries()].filter(([, urls]) => urls.length > 1).map(([description, urls]) => ({ description, urls })),
        thinPages: htmlPages.filter((p) => p.isThinContent).map((p) => p.url),
        noindexPages: htmlPages.filter((p) => p.isNoindex).map((p) => p.url),
        missingTitleCount: htmlPages.filter((p) => !p.title && !p.isJsRenderedShell).length,
        missingMetaDescriptionCount: htmlPages.filter((p) => !p.metaDescription && !p.isJsRenderedShell).length,
        missingH1Count: htmlPages.filter((p) => p.h1Count === 0 && !p.isJsRenderedShell).length,
        multipleH1Count: htmlPages.filter((p) => p.h1Count > 1).length,
    };
}
