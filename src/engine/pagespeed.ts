import { PageSpeedSummary } from "./types";

const PSI_TIMEOUT_MS = 75000;

export const EMPTY_PAGESPEED_SUMMARY: PageSpeedSummary = {
  fetched: false,
  attempted: false,
  errorMessage: null,
  performanceScore: null,
  accessibilityScore: null,
  bestPracticesScore: null,
  seoScore: null,
  desktopPerformanceScore: null,
  desktopAccessibilityScore: null,
  desktopBestPracticesScore: null,
  desktopSeoScore: null,
  coreWebVitals: { lcpMs: null, clsScore: null, tbtMs: null, fcpMs: null, speedIndexMs: null },
  topIssues: [],
  fieldData: { available: false, scope: null, lcpMs: null, clsScore: null, fcpMs: null, inpMs: null, overallCategory: null },
  finalScreenshotDataUrl: null,
  finalScreenshotDesktopDataUrl: null,
};

type LoadingExperienceObj = {
  metrics?: Record<string, { percentile?: number; category?: string }>;
  overall_category?: string;
};

function hasRealMetrics(exp?: LoadingExperienceObj): boolean {
  return !!exp?.metrics && typeof exp.metrics === "object" && Object.keys(exp.metrics).length > 0;
}

export function extractFieldData(data: {
  loadingExperience?: LoadingExperienceObj;
  originLoadingExperience?: LoadingExperienceObj;
}): PageSpeedSummary["fieldData"] {
  const page = data.loadingExperience;
  const origin = data.originLoadingExperience;
  // Fix: an empty `{}` on page.metrics is truthy in JS — require at least one key
  // so originLoadingExperience fallback works properly.
  const src = hasRealMetrics(page) ? page : hasRealMetrics(origin) ? origin : null;
  if (!src?.metrics) {
    return { available: false, scope: null, lcpMs: null, clsScore: null, fcpMs: null, inpMs: null, overallCategory: null };
  }
  const metric = (id: string): number | null => {
    const v = src.metrics?.[id]?.percentile;
    return typeof v === "number" ? v : null;
  };
  const cls = metric("CUMULATIVE_LAYOUT_SHIFT_SCORE");
  const cat = (src.overall_category as "FAST" | "AVERAGE" | "SLOW" | undefined) || null;
  return {
    available: true,
    scope: src === page ? "page" : "origin",
    lcpMs: metric("LARGEST_CONTENTFUL_PAINT_MS"),
    clsScore: cls !== null ? cls / 100 : null,
    fcpMs: metric("FIRST_CONTENTFUL_PAINT_MS"),
    inpMs: metric("INTERACTION_TO_NEXT_PAINT"),
    overallCategory: cat,
  };
}

function sanitizePsiErrorMessage(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extractBestScreenshot(audits: Record<string, unknown>): string | null {
  const fullPage = (audits["full-page-screenshot"] as { details?: { screenshot?: { data?: string } } } | undefined)
    ?.details?.screenshot?.data;
  if (typeof fullPage === "string" && fullPage.startsWith("data:image")) return fullPage;

  const final = (audits["final-screenshot"] as { details?: { data?: string } } | undefined)?.details?.data;
  return typeof final === "string" && final.startsWith("data:image") ? final : null;
}

const SCORED_LIGHTHOUSE_DISPLAY_MODES = new Set(["binary", "numeric", "metricSavings"]);

export function extractLighthouseTopIssues(
  audits: Record<string, { score?: number | null; scoreDisplayMode?: string; title?: string; description?: string }>
): { id: string; title: string; description: string }[] {
  return Object.entries(audits)
    .filter(([, a]) => {
      if (typeof a.score !== "number" || a.score >= 0.9 || !a.title || !a.description) return false;
      // Exclude informational / manual / notApplicable / error audits — an
      // "informative" audit with score 0.5 on a 99/100 Lighthouse run is NOT a failure!
      if (a.scoreDisplayMode && !SCORED_LIGHTHOUSE_DISPLAY_MODES.has(a.scoreDisplayMode)) return false;
      return true;
    })
    .sort((a, b) => (a[1].score ?? 1) - (b[1].score ?? 1))
    .slice(0, 8)
    .map(([id, a]) => ({
      id,
      title: a.title as string,
      description: (a.description as string).replace(/\[.*?\]\(.*?\)/g, "").trim(),
    }));
}

async function fetchPageSpeedInsightsPrimary(targetUrl: string, byokApiKey?: string | null): Promise<PageSpeedSummary> {
  const empty: PageSpeedSummary = { ...EMPTY_PAGESPEED_SUMMARY, attempted: true };

  const apiKey = byokApiKey || process.env.PAGESPEED_API_KEY;
  const usingByok = !!byokApiKey;
  const params = new URLSearchParams();
  params.set("url", targetUrl);
  params.set("strategy", "mobile");
  ["performance", "accessibility", "best-practices", "seo"].forEach((c) => params.append("category", c));
  if (apiKey) params.set("key", apiKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PSI_TIMEOUT_MS);

  try {
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      let reason = `PageSpeed Insights returned HTTP ${res.status}.`;
      try {
        const errBody = await res.json();
        const msg = errBody?.error?.message;
        if (typeof msg === "string" && msg.trim()) reason = sanitizePsiErrorMessage(msg.trim());
      } catch {
        // keep generic status-based reason
      }
      const keySource = usingByok ? "your configured API key" : "the site's configured API key";
      if (res.status === 400 && apiKey) reason = `Invalid PageSpeed Insights API key, or a malformed request. (${reason})`;
      if (res.status === 403) {
        reason =
          `${keySource[0].toUpperCase()}${keySource.slice(1)} isn't authorized to call the PageSpeed Insights API. ` +
          `The single most common cause: the key has an "HTTP referrer" restriction in Google Cloud Console, which only works for calls made directly from a browser — a server-side request like this one has no referrer header, so a referrer-restricted key is rejected every time. ` +
          `Fix: in Google Cloud Console, under the key's "Application restrictions" choose "None" (an IP-address restriction can also fail unpredictably here, since server hosting commonly uses non-fixed outbound IPs), and confirm the PageSpeed Insights API is enabled for that key's project. (${reason})`;
      }
      if (res.status === 429) reason = `PageSpeed Insights quota exceeded for ${usingByok ? "your API key" : "the site's shared free tier"}. (${reason})`;
      return { ...empty, errorMessage: reason };
    }
    const data = await res.json();
    const lh = data?.lighthouseResult;
    if (!lh) {
      const psiError = data?.error?.message;
      return {
        ...empty,
        errorMessage:
          typeof psiError === "string" && psiError.trim()
            ? sanitizePsiErrorMessage(psiError.trim())
            : "PageSpeed Insights responded but returned no Lighthouse result for this URL (it may be unreachable from Google's crawler, or blocked for automated tools).",
      };
    }

    const categories = lh.categories || {};
    const audits: Record<
      string,
      { score: number | null; scoreDisplayMode?: string; title?: string; description?: string; numericValue?: number }
    > = lh.audits || {};

    const pct = (cat: { score?: number } | undefined): number | null =>
      typeof cat?.score === "number" ? Math.round(cat.score * 100) : null;

    const metricMs = (id: string): number | null =>
      typeof audits[id]?.numericValue === "number" ? Math.round(audits[id].numericValue as number) : null;

    const failingAudits = extractLighthouseTopIssues(audits);
    const finalScreenshotDataUrl = extractBestScreenshot(audits);
    const fieldData = extractFieldData(data);

    return {
      fetched: true,
      attempted: true,
      errorMessage: null,
      performanceScore: pct(categories.performance),
      accessibilityScore: pct(categories.accessibility),
      bestPracticesScore: pct(categories["best-practices"]),
      seoScore: pct(categories.seo),
      desktopPerformanceScore: null,
      desktopAccessibilityScore: null,
      desktopBestPracticesScore: null,
      desktopSeoScore: null,
      coreWebVitals: {
        lcpMs: metricMs("largest-contentful-paint"),
        clsScore: audits["cumulative-layout-shift"]?.numericValue ?? null,
        tbtMs: metricMs("total-blocking-time"),
        fcpMs: metricMs("first-contentful-paint"),
        speedIndexMs: metricMs("speed-index"),
        inpMs: fieldData?.inpMs ?? null,
      },
      topIssues: failingAudits,
      fieldData,
      finalScreenshotDataUrl,
      finalScreenshotDesktopDataUrl: null,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ...empty,
      errorMessage: isAbort
        ? `PageSpeed Insights didn't respond within ${PSI_TIMEOUT_MS / 1000}s — Google's Lighthouse run is likely just slow for this URL right now.`
        : `PageSpeed Insights request failed: ${err instanceof Error ? err.message : "unknown network error"}.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

const DESKTOP_PASS_TIMEOUT_MS = 45000;

interface DesktopPassResult {
  screenshot: string | null;
  desktopPerformanceScore: number | null;
  desktopAccessibilityScore: number | null;
  desktopBestPracticesScore: number | null;
  desktopSeoScore: number | null;
}

/**
 * Independent, parallel desktop-viewport PSI pass — captures BOTH the
 * high-resolution desktop screenshot AND desktop Lighthouse scores so
 * fast-desktop / slow-mobile (or vice versa) pages aren't half-measured.
 */
async function fetchDesktopPass(targetUrl: string, apiKey: string | undefined): Promise<DesktopPassResult> {
  const empty: DesktopPassResult = {
    screenshot: null,
    desktopPerformanceScore: null,
    desktopAccessibilityScore: null,
    desktopBestPracticesScore: null,
    desktopSeoScore: null,
  };
  const params = new URLSearchParams();
  params.set("url", targetUrl);
  params.set("strategy", "desktop");
  ["performance", "accessibility", "best-practices", "seo"].forEach((c) => params.append("category", c));
  if (apiKey) params.set("key", apiKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DESKTOP_PASS_TIMEOUT_MS);
  try {
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) return empty;
    const data = await res.json();
    const lh = data?.lighthouseResult;
    const categories = lh?.categories || {};
    const pct = (cat: { score?: number } | undefined): number | null =>
      typeof cat?.score === "number" ? Math.round(cat.score * 100) : null;
    return {
      screenshot: extractBestScreenshot(lh?.audits || {}),
      desktopPerformanceScore: pct(categories.performance),
      desktopAccessibilityScore: pct(categories.accessibility),
      desktopBestPracticesScore: pct(categories["best-practices"]),
      desktopSeoScore: pct(categories.seo),
    };
  } catch {
    return empty;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPageSpeedInsights(targetUrl: string, byokApiKey?: string | null): Promise<PageSpeedSummary> {
  const apiKey = byokApiKey || process.env.PAGESPEED_API_KEY;
  const [primary, desktop] = await Promise.all([
    fetchPageSpeedInsightsPrimary(targetUrl, byokApiKey),
    fetchDesktopPass(targetUrl, apiKey),
  ]);
  return {
    ...primary,
    desktopPerformanceScore: desktop.desktopPerformanceScore,
    desktopAccessibilityScore: desktop.desktopAccessibilityScore,
    desktopBestPracticesScore: desktop.desktopBestPracticesScore,
    desktopSeoScore: desktop.desktopSeoScore,
    finalScreenshotDesktopDataUrl: desktop.screenshot,
  };
}
