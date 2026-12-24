import { CruxMetric, CruxSummary } from "./types";

const CRUX_TIMEOUT_MS = 8000;
const CRUX_ENDPOINT = "https://chromeuxreport.googleapis.com/v1/records:queryRecord";

export const EMPTY_CRUX_SUMMARY: CruxSummary = {
  available: false,
  reason: "not_configured",
  origin: null,
  url: null,
  scope: null,
  collectionPeriod: null,
  metrics: [],
};

interface CruxHistogramBin {
  start: number;
  end?: number;
  density?: number;
}

interface CruxMetricRaw {
  histogram?: CruxHistogramBin[];
  percentiles?: { p75?: number };
}

interface CruxApiResponse {
  record?: {
    key?: { origin?: string; url?: string };
    metrics?: Record<string, CruxMetricRaw>;
    collectionPeriod?: {
      firstDate?: { year: number; month: number; day: number };
      lastDate?: { year: number; month: number; day: number };
    };
  };
}

const METRIC_DEFS: {
  cruxKey: string;
  id: string;
  label: string;
  unit: "ms" | "score";
  good: number;
  poor: number;
}[] = [
  { cruxKey: "largest_contentful_paint", id: "lcp", label: "Largest Contentful Paint", unit: "ms", good: 2500, poor: 4000 },
  { cruxKey: "cumulative_layout_shift", id: "cls", label: "Cumulative Layout Shift", unit: "score", good: 0.1, poor: 0.25 },
  { cruxKey: "interaction_to_next_paint", id: "inp", label: "Interaction to Next Paint", unit: "ms", good: 200, poor: 500 },
  { cruxKey: "experimental_time_to_first_byte", id: "ttfb", label: "Time to First Byte", unit: "ms", good: 800, poor: 1800 },
];

function verdictFor(value: number, good: number, poor: number): "good" | "needs-improvement" | "poor" {
  if (value <= good) return "good";
  if (value <= poor) return "needs-improvement";
  return "poor";
}

function formatDate(d?: { year: number; month: number; day: number }): string | null {
  if (!d) return null;
  return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

function parseCruxResponse(data: CruxApiResponse): { collectionPeriod: CruxSummary["collectionPeriod"]; metrics: CruxMetric[] } | null {
  const rawMetrics = data.record?.metrics;
  if (!rawMetrics) return null;
  const metrics = METRIC_DEFS.map((def) => {
    const raw = rawMetrics[def.cruxKey];
    const p75 = raw?.percentiles?.p75;
    if (typeof p75 !== "number") return null;
    return {
      id: def.id,
      label: def.label,
      unit: def.unit,
      p75,
      verdict: verdictFor(p75, def.good, def.poor),
    };
  }).filter((m): m is NonNullable<typeof m> => m !== null);

  if (metrics.length === 0) return null;
  return {
    collectionPeriod: {
      firstDate: formatDate(data.record?.collectionPeriod?.firstDate),
      lastDate: formatDate(data.record?.collectionPeriod?.lastDate),
    },
    metrics,
  };
}

async function queryCruxRecord(
  keyBody: { url: string } | { origin: string },
  apiKey: string,
  signal: AbortSignal
): Promise<{ status: number; data: CruxApiResponse | null; googleMessage: string }> {
  const res = await fetch(`${CRUX_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(keyBody),
  });
  if (res.status === 404) {
    return { status: 404, data: null, googleMessage: "" };
  }
  if (!res.ok) {
    let googleMessage = "";
    try {
      const body = await res.json();
      googleMessage = body?.error?.message || body?.error?.status || "";
    } catch {
      /* ignore */
    }
    return { status: res.status, data: null, googleMessage };
  }
  const data = (await res.json()) as CruxApiResponse;
  return { status: res.status, data, googleMessage: "" };
}

export async function fetchCruxSummary(targetUrl: string, byokApiKey?: string | null): Promise<CruxSummary> {
  const apiKey = byokApiKey || process.env.CRUX_API_KEY || process.env.PAGESPEED_API_KEY;
  if (!apiKey) {
    return { ...EMPTY_CRUX_SUMMARY, reason: "not_configured" };
  }

  let origin: string;
  try {
    origin = new URL(targetUrl).origin;
  } catch {
    return { ...EMPTY_CRUX_SUMMARY, reason: "invalid_url" };
  }

  const normalizedTarget = (() => {
    try {
      const u = new URL(targetUrl);
      u.hash = "";
      return u.toString();
    } catch {
      return targetUrl;
    }
  })();

  const shouldTryUrlFirst = normalizedTarget !== `${origin}/` && normalizedTarget !== origin;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CRUX_TIMEOUT_MS);
  try {
    // Try exact URL first when auditing a specific page (not homepage root) so
    // fast specific pages aren't judged solely by origin-wide averages, then
    // gracefully fall back to origin-level data on 404.
    if (shouldTryUrlFirst) {
      const urlRes = await queryCruxRecord({ url: normalizedTarget }, apiKey, controller.signal);
      if (urlRes.status >= 200 && urlRes.status < 300 && urlRes.data) {
        const parsed = parseCruxResponse(urlRes.data);
        if (parsed) {
          return {
            available: true,
            reason: null,
            origin,
            url: normalizedTarget,
            scope: "url",
            collectionPeriod: parsed.collectionPeriod,
            metrics: parsed.metrics,
          };
        }
      } else if (urlRes.status !== 404) {
        const notEnabled = urlRes.status === 403 && /disabled|not been used|permission/i.test(urlRes.googleMessage);
        return {
          available: false,
          reason: notEnabled ? "not_enabled" : "request_failed",
          origin,
          url: normalizedTarget,
          scope: null,
          collectionPeriod: null,
          metrics: [],
        };
      }
    }

    const res = await queryCruxRecord({ origin }, apiKey, controller.signal);

    if (res.status === 404) {
      return { available: false, reason: "no_data", origin, url: shouldTryUrlFirst ? normalizedTarget : null, scope: null, collectionPeriod: null, metrics: [] };
    }
    if (res.status < 200 || res.status >= 300 || !res.data) {
      console.error(`[crux] ${res.status} for origin ${origin}${res.googleMessage ? `: ${res.googleMessage}` : ""}`);
      const notEnabled = res.status === 403 && /disabled|not been used|permission/i.test(res.googleMessage);
      return {
        available: false,
        reason: notEnabled ? "not_enabled" : "request_failed",
        origin,
        url: shouldTryUrlFirst ? normalizedTarget : null,
        scope: null,
        collectionPeriod: null,
        metrics: [],
      };
    }

    const parsed = parseCruxResponse(res.data);
    if (!parsed) {
      return { available: false, reason: "no_data", origin, url: shouldTryUrlFirst ? normalizedTarget : null, scope: null, collectionPeriod: null, metrics: [] };
    }

    return {
      available: true,
      reason: null,
      origin,
      url: shouldTryUrlFirst ? normalizedTarget : null,
      scope: "origin",
      collectionPeriod: parsed.collectionPeriod,
      metrics: parsed.metrics,
    };
  } catch {
    return { available: false, reason: "request_failed", origin, url: shouldTryUrlFirst ? normalizedTarget : null, scope: null, collectionPeriod: null, metrics: [] };
  } finally {
    clearTimeout(timer);
  }
}
