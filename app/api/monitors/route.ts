import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { assertSafeUrl, UnsafeUrlError } from "@/lib/url-safety";
import {
  MONITOR_DEFAULT_THRESHOLD,
  MONITOR_LIMIT_PER_USER,
  isAllowedThreshold,
  maskWebhook,
  normalizeMonitorUrl,
  validateWebhookUrl,
} from "@/lib/monitors";
import { countMonitorsForUser, createMonitor, deleteMonitorForUser, listMonitorsForUser } from "@/lib/monitor-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(err: unknown) {
  if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  return NextResponse.json({ error: err instanceof Error ? err.message : "Monitor request failed." }, { status: 500 });
}

/** The signed-in user's monitors. Webhook URLs are masked, since they are secrets. */
export async function GET(req: NextRequest) {
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const monitors = await listMonitorsForUser(identity.uid);
    return NextResponse.json({
      limit: MONITOR_LIMIT_PER_USER,
      monitors: monitors.map((m) => ({
        id: m.id,
        url: m.url,
        host: m.host,
        threshold: m.threshold,
        webhook: maskWebhook(m.webhookUrl),
        lastScore: m.lastScore,
        lastCheckedAt: m.lastCheckedAt,
        createdAt: m.createdAt,
      })),
    });
  } catch (err) {
    return fail(err);
  }
}

/** Adds a monitor. The site must pass the same SSRF checks as an audit. */
export async function POST(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const body = (await req.json().catch(() => null)) as { url?: unknown; threshold?: unknown; webhookUrl?: unknown } | null;

    const site = normalizeMonitorUrl(typeof body?.url === "string" ? body.url : "");
    if (!site) return NextResponse.json({ error: "Enter a valid website address." }, { status: 400 });

    const threshold = body?.threshold == null ? MONITOR_DEFAULT_THRESHOLD : Number(body.threshold);
    if (!isAllowedThreshold(threshold)) return NextResponse.json({ error: "Choose a drop of 0.5, 1 or 2 points." }, { status: 400 });

    let webhookUrl: string | null = null;
    if (typeof body?.webhookUrl === "string" && body.webhookUrl.trim()) {
      const v = validateWebhookUrl(body.webhookUrl);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      webhookUrl = v.url;
    }

    try {
      await assertSafeUrl(site.url);
    } catch (err) {
      if (err instanceof UnsafeUrlError) return NextResponse.json({ error: "That address can't be monitored." }, { status: 400 });
      throw err;
    }

    const count = await countMonitorsForUser(identity.uid);
    if (count >= MONITOR_LIMIT_PER_USER) {
      return NextResponse.json({ error: `You can monitor up to ${MONITOR_LIMIT_PER_USER} sites. Remove one to add another.` }, { status: 409 });
    }

    const id = await createMonitor({ uid: identity.uid, url: site.url, host: site.host, threshold, webhookUrl });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return NextResponse.json({ error: "Monitor not found." }, { status: 404 });
    const removed = await deleteMonitorForUser(identity.uid, id);
    if (!removed) return NextResponse.json({ error: "Monitor not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}
