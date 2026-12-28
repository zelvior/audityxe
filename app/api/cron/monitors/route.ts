import { NextRequest, NextResponse } from "next/server";
import { runAudit } from "@/lib/analyze";
import { alertText, isMonitorDue, isRegression, MONITOR_INTERVAL_MS, MONITORS_PER_CRON_RUN, webhookPayload, validateWebhookUrl } from "@/lib/monitors";
import { dueMonitors, recordMonitorCheck } from "@/lib/monitor-store";
import { sendPayloadToAccount } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily check of each due monitor. The Cloudflare Worker in cloudflare-worker/ calls this at 08:00 UTC with a fast audit. A drop of at least the
 * monitor's threshold since the last check sends a web push to the owner's devices and posts to
 * their Slack or Discord webhook, if one is set. CRON_SECRET protects it, like the other crons.
 * One failing site never stops the rest.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const now = new Date();
  const candidates = await dueMonitors(MONITORS_PER_CRON_RUN, new Date(now.getTime() - MONITOR_INTERVAL_MS).toISOString());
  const checked: { host: string; score: number; alerted: boolean }[] = [];
  const failed: string[] = [];

  for (const m of candidates) {
    if (!isMonitorDue(m.lastCheckedAt, now.getTime())) continue;
    try {
      const result = await runAudit(m.url, undefined, { includePromo: false, includePageSpeed: false, crawlMode: "fast" });
      const next = result.overall;
      const alerted = isRegression(m.lastScore, next, m.threshold);
      await recordMonitorCheck(m.id, next, now);
      checked.push({ host: m.host, score: next, alerted });

      if (alerted && m.lastScore != null) {
        const text = alertText(m.host, m.lastScore, next);
        await sendPayloadToAccount(m.uid, {
          title: "Your site's score dropped",
          body: text,
          tag: `monitor-${m.id}`,
          url: "/monitor",
        });
        const hook = m.webhookUrl ? validateWebhookUrl(m.webhookUrl) : null;
        if (hook && hook.ok) {
          await fetch(hook.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: webhookPayload(hook.kind, text),
            signal: AbortSignal.timeout(10_000),
            redirect: "error",
          }).catch((err) => console.error("[monitors] webhook failed:", err instanceof Error ? err.message : err));
        }
      }
    } catch {
      failed.push(m.host);
    }
  }

  return NextResponse.json({ ok: failed.length === 0, checked, failed, considered: candidates.length });
}
