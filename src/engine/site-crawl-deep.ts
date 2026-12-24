import {
  evaluateRobotsTxt,
  hasNoindexDirective,
  isRobotsPathDisallowed,
  looksLikeHtmlResponse,
  parseHtmlDocument,
} from "./html-parse";
import { fetchSafe } from "./url-safety";
import { isGenuineThinContent, isJsRenderedShellHtml } from "./site-crawl";

export interface DeepCrawledPage {
  url: string;
  statusCode: number | null;
  finalUrl: string | null;
  title: string | null;
  metaDescription: string | null;
  h1Count: number;
  wordCount: number;
  isThinContent: boolean;
  isJsRenderedShell: boolean;
  isNoindex: boolean;
  canonicalUrl: string | null;
  internalLinks: string[];
  brokenLinks: { url: string; statusCode: number; label: string }[];
  missingAltCount: number;
  loadTimeMs: number;
  error: string | null;
  discoveredVia?: "seed" | "link" | "sitemap";
}

export interface DeepSiteCrawlResult {
  crawledCount: number;
  discoveredCount: number;
  pageLimitReached: boolean;
  robotsTxtFetched: boolean;
  robotsDisallowRules: string[];
  sitemapUrlsFound: number;
  sitemapSeedsCrawled: number;
  pages: DeepCrawledPage[];
  brokenLinksTotal: number;
  orphanUrls: string[];
  duplicateTitles: { title: string; urls: string[] }[];
  duplicateDescriptions: { description: string; urls: string[] }[];
  thinPages: string[];
  noindexPages: string[];
  slowPages: { url: string; loadTimeMs: number }[];
}

const NON_HTML_ASSET_RE =
  /\.(?:pdf|zip|tar|gz|rar|7z|png|jpe?g|gif|webp|avif|svg|ico|mp3|mp4|webm|mov|avi|woff2?|ttf|eot|css|js|mjs|json|xml|txt|csv|docx?|xlsx?)(?:[?#]|$)/i;

function normalizeSameOriginUrl(raw: string, originHost: string, baseUrl: string): string | null {
  try {
    const u = new URL(raw, baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.hostname !== originHost) return null;
    u.hash = "";
    const clean = u.toString();
    if (NON_HTML_ASSET_RE.test(clean)) return null;
    return clean;
  } catch {
    return null;
  }
}

function normalizeForTrailingSlashCompare(u: string): string {
  return u.replace(/\/+$/, "") || "/";
}

async function probeBrokenLinks(urls: string[], originHost: string, timeoutMs: number, allowLocal = false): Promise<{ url: string; statusCode: number; label: string }[]> {
  const broken: { url: string; statusCode: number; label: string }[] = [];
  await Promise.all(
    urls.slice(0, 15).map(async (targetUrl) => {
      // Fix FP: Never flag non-HTML assets (.pdf etc.) as broken HTML pages here
      if (NON_HTML_ASSET_RE.test(targetUrl)) return;
      try {
        let res = await fetchSafe(targetUrl, { method: "HEAD", timeoutMs, allowLocal });
        // Fall back to GET on HEAD 404/405/403/501
        if (!res.ok && (res.status === 404 || res.status === 405 || res.status === 403 || res.status === 501)) {
          res = await fetchSafe(targetUrl, { method: "GET", timeoutMs, allowLocal });
        } else {
          await res.body?.cancel().catch(() => {});
        }

        // Fix FP: Trailing-slash canonical redirect (/about -> /about/) returning 200 is NOT broken!
        if (res.ok) {
          await res.body?.cancel().catch(() => {});
          return;
        }
        // Fix FP: 401/403/429/WAF statuses are NOT broken links!
        if (res.status === 401 || res.status === 403 || res.status === 405 || res.status === 408 || res.status === 429 || res.status === 400 || res.status === 503) {
          await res.body?.cancel().catch(() => {});
          return;
        }
        if (res.status === 404 || res.status === 410 || res.status >= 500) {
          // Double-check redirect URL didn't just add/strip trailing slash
          const finalUrl = res.url || targetUrl;
          if (normalizeForTrailingSlashCompare(finalUrl) === normalizeForTrailingSlashCompare(targetUrl)) {
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            if (!ct || looksLikeHtmlResponse(ct)) {
              broken.push({
                url: targetUrl,
                statusCode: res.status,
                label: res.status === 404 ? "404 Not Found" : res.status === 410 ? "410 Gone" : `${res.status} Server Error`,
              });
            }
          }
        } else {
          await res.body?.cancel().catch(() => {});
        }
      } catch {
        // Timeout / network error — not a confirmed broken link
      }
    })
  );
  return broken;
}

export async function crawlSiteDeep(
  startUrl: string,
  options: { pageLimit?: number; timeoutMs?: number; concurrency?: number; checkLinks?: boolean; allowLocal?: boolean } = {}
): Promise<DeepSiteCrawlResult> {
  const pageLimit = options.pageLimit ?? 30;
  const timeoutMs = options.timeoutMs ?? 4500;
  const concurrency = options.concurrency ?? 5;
  const checkLinks = options.checkLinks ?? true;
  const allowLocal = options.allowLocal ?? false;

  const startParsed = new URL(startUrl);
  const origin = startParsed.origin;
  const originHost = startParsed.hostname;

  // Fetch & parse robots.txt with RFC 9309 rules (Allow:, agent specificity, consecutive User-agent:, # comments, /a vs /about)
  let robotsTxtFetched = false;
  let robotsTxtContent: string | null = null;
  let robotsDisallowRules: string[] = [];
  const sitemapUrlsFromRobots: string[] = [];

  try {
    const rRes = await fetchSafe(`${origin}/robots.txt`, { method: "GET", timeoutMs, allowLocal });
    if (rRes.ok) {
      const ct = (rRes.headers.get("content-type") || "").toLowerCase();
      const txt = await rRes.text().catch(() => "");
      if (!looksLikeHtmlResponse(ct) && !/<html[\s>]|<!doctype html/i.test(txt)) {
        robotsTxtFetched = true;
        robotsTxtContent = txt;
        const parsedRobots = evaluateRobotsTxt(txt, "AudityxeBot");
        robotsDisallowRules = parsedRobots.disallowRules;
        sitemapUrlsFromRobots.push(...parsedRobots.sitemaps);
      }
    }
  } catch {
    /* ignore */
  }

  // Discover sitemap URLs
  const sitemapLocs = sitemapUrlsFromRobots.length > 0 ? sitemapUrlsFromRobots : [`${origin}/sitemap.xml`];
  const validSitemapUrls: string[] = [];
  const sitemapSet = new Set<string>();
  for (const rawSmUrl of sitemapLocs.slice(0, 3)) {
    try {
      const smUrl = new URL(rawSmUrl, origin).toString();
      const smRes = await fetchSafe(smUrl, { method: "GET", timeoutMs, allowLocal });
      if (!smRes.ok) continue;
      const xml = await smRes.text().catch(() => "");
      if (!/<(?:urlset|sitemapindex)\b/i.test(xml)) continue;
      for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
        const norm = normalizeSameOriginUrl(m[1].trim(), originHost, origin);
        if (norm && !sitemapSet.has(norm)) {
          sitemapSet.add(norm);
          validSitemapUrls.push(norm);
        }
      }
    } catch {
      /* ignore */
    }
  }

  const robotsRules = robotsTxtContent ? evaluateRobotsTxt(robotsTxtContent, "AudityxeBot") : null;
  const visited = new Set<string>();
  const discoveredViaLink = new Set<string>();
  const queue: { url: string; discoveredVia: "seed" | "link" | "sitemap" }[] = [
    { url: startUrl, discoveredVia: "seed" },
  ];
  const enqueued = new Set<string>([startUrl]);

  // Enqueue sitemap URLs so deep crawl actually audits sitemap pages too
  for (const sm of validSitemapUrls.slice(0, pageLimit * 2)) {
    if (!enqueued.has(sm)) {
      enqueued.add(sm);
      queue.push({ url: sm, discoveredVia: "sitemap" });
    }
  }

  const pages: DeepCrawledPage[] = [];
  let pageLimitReached = false;

  while (queue.length > 0 && pages.length < pageLimit) {
    const batch: { url: string; discoveredVia: "seed" | "link" | "sitemap" }[] = [];
    while (queue.length > 0 && batch.length < concurrency && pages.length + batch.length < pageLimit) {
      const next = queue.shift()!;
      if (visited.has(next.url)) continue;
      if (next.discoveredVia !== "seed" && robotsRules) {
        try {
          if (isRobotsPathDisallowed(new URL(next.url).pathname, robotsRules)) continue;
        } catch {
          /* ignore */
        }
      }
      visited.add(next.url);
      batch.push(next);
    }
    if (batch.length === 0) break;

    const batchRes = await Promise.all(
      batch.map(async (item): Promise<DeepCrawledPage & { discoveredVia: "seed" | "link" | "sitemap" }> => {
        const t0 = Date.now();
        try {
          const res = await fetchSafe(item.url, { method: "GET", timeoutMs, allowLocal });
          const loadTimeMs = Date.now() - t0;
          const ct = (res.headers.get("content-type") || "").toLowerCase();
          if (!res.ok || (ct && !looksLikeHtmlResponse(ct))) {
            await res.body?.cancel().catch(() => {});
            return {
              url: item.url,
              statusCode: res.status,
              finalUrl: res.url || item.url,
              title: null,
              metaDescription: null,
              h1Count: 0,
              wordCount: 0,
              isThinContent: false,
              isJsRenderedShell: false,
              isNoindex: false,
              canonicalUrl: null,
              internalLinks: [],
              brokenLinks: [],
              missingAltCount: 0,
              loadTimeMs,
              error: !res.ok ? `HTTP ${res.status}` : null,
              discoveredVia: item.discoveredVia,
            };
          }

          const html = await res.text().catch(() => "");
          const doc = parseHtmlDocument(html, item.url);
          const { $ } = doc;
          const title = $("title").first().text().trim() || null;
          const metaDescription = doc.getMetaByName("description");
          const h1Count = $("h1").length;
          const text = doc.visibleBodyText;
          const wordCount = text ? text.split(/\s+/).length : 0;
          const jsShell = isJsRenderedShellHtml(html, wordCount);
          const isThinContent = isGenuineThinContent(html, wordCount);
          const metaRobots =
            [doc.getMetaByName("robots"), doc.getMetaByName("googlebot")].filter(Boolean).join(", ") || null;
          const isNoindex = hasNoindexDirective(metaRobots, res.headers.get("x-robots-tag"));
          const canonicalUrl = doc.getLinkByRel("canonical");
          let missingAltCount = 0;
          $("img").each((_, el) => {
            if ($(el).attr("alt") === undefined) missingAltCount++;
          });

          const effectiveBase = doc.effectiveBaseUrl || item.url;

          const internalLinks: string[] = [];
          const seenLocal = new Set<string>();
          $("a[href]").each((_, el) => {
            const href = ($(el).attr("href") || "").trim();
            if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript|data):/i.test(href)) return;
            const norm = normalizeSameOriginUrl(href, originHost, effectiveBase);
            if (norm && !seenLocal.has(norm)) {
              seenLocal.add(norm);
              internalLinks.push(norm);
              discoveredViaLink.add(norm);
              if (!enqueued.has(norm) && !visited.has(norm)) {
                enqueued.add(norm);
                queue.push({ url: norm, discoveredVia: "link" });
              }
            }
          });

          const brokenLinks = checkLinks ? await probeBrokenLinks(internalLinks.slice(0, 10), originHost, timeoutMs, allowLocal) : [];

          return {
            url: item.url,
            statusCode: res.status,
            finalUrl: res.url || item.url,
            title,
            metaDescription,
            h1Count,
            wordCount,
            isThinContent,
            isJsRenderedShell: jsShell,
            isNoindex,
            canonicalUrl,
            internalLinks,
            brokenLinks,
            missingAltCount,
            loadTimeMs,
            error: null,
            discoveredVia: item.discoveredVia,
          };
        } catch (err) {
          return {
            url: item.url,
            statusCode: null,
            finalUrl: null,
            title: null,
            metaDescription: null,
            h1Count: 0,
            wordCount: 0,
            isThinContent: false,
            isJsRenderedShell: false,
            isNoindex: false,
            canonicalUrl: null,
            internalLinks: [],
            brokenLinks: [],
            missingAltCount: 0,
            loadTimeMs: Date.now() - t0,
            error: err instanceof Error ? err.message : "Fetch failed",
            discoveredVia: item.discoveredVia,
          };
        }
      })
    );

    pages.push(...batchRes);
    if (queue.length > 0 && pages.length >= pageLimit) {
      pageLimitReached = true;
    }
  }

  const crawledClean: DeepCrawledPage[] = pages.map(({ discoveredVia: _d, ...rest }) => rest);
  const htmlPages = pages.filter((p) => !p.error && p.statusCode === 200 && (p.title !== null || p.h1Count > 0 || p.wordCount > 0 || p.isJsRenderedShell));

  const titleMap = new Map<string, string[]>();
  const descMap = new Map<string, string[]>();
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

  // Fix orphan FP: only report sitemap URLs not linked by any crawled page when site wasn't truncated before linking hubs
  const orphanUrls =
    validSitemapUrls.length > 0 && (!pageLimitReached || pages.length >= pageLimit)
      ? validSitemapUrls.filter((u) => !discoveredViaLink.has(u) && !htmlPages.some((p) => p.url === u && p.discoveredVia === "seed")).slice(0, 10)
      : [];

  return {
    crawledCount: crawledClean.length,
    discoveredCount: enqueued.size,
    pageLimitReached,
    robotsTxtFetched,
    robotsDisallowRules,
    sitemapUrlsFound: validSitemapUrls.length,
    sitemapSeedsCrawled: pages.filter((p) => p.discoveredVia === "sitemap").length,
    pages: crawledClean,
    brokenLinksTotal: crawledClean.reduce((sum, p) => sum + p.brokenLinks.length, 0),
    orphanUrls,
    duplicateTitles: [...titleMap.entries()].filter(([, urls]) => urls.length > 1).map(([title, urls]) => ({ title, urls })),
    duplicateDescriptions: [...descMap.entries()].filter(([, urls]) => urls.length > 1).map(([description, urls]) => ({ description, urls })),
    thinPages: htmlPages.filter((p) => p.isThinContent).map((p) => p.url),
    noindexPages: htmlPages.filter((p) => p.isNoindex).map((p) => p.url),
    slowPages: htmlPages.filter((p) => p.loadTimeMs > 2500).map((p) => ({ url: p.url, loadTimeMs: p.loadTimeMs })),
  };
}
