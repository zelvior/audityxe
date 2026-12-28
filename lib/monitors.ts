// Scheduled site monitoring. Pure logic only: storage lives in monitor-store.ts, the cron in
// app/api/cron/monitors. Monitors keep the site URL, the overall score, and timestamps. Nothing
// about the audit itself is kept.

export const MONITOR_LIMIT_PER_USER = 3;
export const MONITOR_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Score drops that count as a regression, in points out of 10. */
export const MONITOR_THRESHOLDS = [0.5, 1, 2] as const;
export const MONITOR_DEFAULT_THRESHOLD = 0.5;
/** Monitors checked in one cron run. Each check is a full audit, so this stays small. */
export const MONITORS_PER_CRON_RUN = 5;

export interface MonitorRecord {
  id: string;
  uid: string;
  url: string;
  host: string;
  threshold: number;
  webhookUrl: string | null;
  lastScore: number | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export function isMonitorDue(lastCheckedAt: string | null, now: number): boolean {
  if (!lastCheckedAt) return true;
  const last = Date.parse(lastCheckedAt);
  if (!Number.isFinite(last)) return true;
  return now - last >= MONITOR_INTERVAL_MS;
}

/** True when the score fell by at least `threshold` since the last check. */
export function isRegression(previous: number | null, next: number, threshold: number): boolean {
  if (previous == null || !Number.isFinite(previous) || !Number.isFinite(next)) return false;
  return previous - next >= threshold - 1e-9;
}

export function isAllowedThreshold(value: number): boolean {
  return (MONITOR_THRESHOLDS as readonly number[]).includes(value);
}

export type WebhookKind = "slack" | "discord";

/**
 * Only Slack and Discord incoming webhooks are accepted. The host and path are checked, so the
 * server can never be pointed at an arbitrary address.
 */
export function validateWebhookUrl(raw: string): { ok: true; url: string; kind: WebhookKind } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: "The webhook URL isn't valid." };
  }
  if (parsed.protocol !== "https:") return { ok: false, error: "The webhook must use https." };
  if (parsed.username || parsed.password) return { ok: false, error: "The webhook URL can't contain a login." };
  const host = parsed.hostname.toLowerCase();
  if (host === "hooks.slack.com" && /^\/services\/[A-Za-z0-9/_-]+$/.test(parsed.pathname)) {
    return { ok: true, url: parsed.toString(), kind: "slack" };
  }
  if ((host === "discord.com" || host === "discordapp.com") && /^\/api\/webhooks\/\d+\/[\w-]+$/.test(parsed.pathname)) {
    return { ok: true, url: parsed.toString(), kind: "discord" };
  }
  return { ok: false, error: "Only Slack and Discord incoming webhooks are supported." };
}

/** Shows enough of a webhook to recognise it, without showing the secret part. */
export function maskWebhook(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.slice(-4);
    return `${parsed.hostname}/…${tail}`;
  } catch {
    return "webhook";
  }
}

/** Normalizes a user-entered site into a host and https URL. Returns null for empty input. */
export function normalizeMonitorUrl(raw: string): { url: string; host: string } | null {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.length > 300) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname.includes(".")) return null;
  return { url: `${parsed.protocol}//${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`, host: parsed.hostname.toLowerCase() };
}

export function alertText(host: string, previous: number, next: number): string {
  return `Audityxe: ${host} dropped from ${previous.toFixed(1)} to ${next.toFixed(1)} out of 10.`;
}

/** Body for a Slack or Discord webhook. Each service expects a different key. */
export function webhookPayload(kind: WebhookKind, text: string): string {
  return JSON.stringify(kind === "slack" ? { text } : { content: text });
}
