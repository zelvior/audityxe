import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { runAudit } from "@/lib/analyze";
import { sendAuditPush } from "@/lib/push";
import { refundWeeklyFeatureUsage } from "@/lib/rate-limit";
import { saveLastAuditScore } from "@/lib/badge-store";
import { logAuditRecord, recordAuditFailure } from "@/lib/audit-log";
import { resolveAuditRequest, ResolvedAuditRequest } from "@/lib/audit-request";
import { reportAbuse } from "@/lib/abuse/enforce";
import { buildAutoFixPlan } from "@/lib/auto-pr-plan";
import { signAutoFixToken } from "@/lib/auto-fix-token";
import { AuditResult } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

const NDJSON = "application/x-ndjson";

function safeHostname(raw: string): string {
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return raw;
  }
}

type Outcome = { ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string };

/**
 * Runs one audit and does its bookkeeping. Both the JSON and the streamed response use this,
 * so they can't drift apart. Nothing here writes the audit result to the database. Only the
 * score history row (metadata: host, score, grade, counts) is logged, as before.
 */
async function performAudit(
  req: NextRequest,
  data: ResolvedAuditRequest,
  onProgress?: (message: string, stage?: number) => void
): Promise<Outcome> {
  const {
    url,
    competitorUrl,
    crawlMode,
    includePromo,
    promoLockReason,
    byok,
    includePageSpeed,
    pageSpeedLockReason,
    psiByokKey,
    cruxByokKey,
    consumedSharedPsiQuota,
    identity,
    plan,
    used,
    limit,
    remaining,
  } = data;

  try {
    const result: AuditResult = await runAudit(url, competitorUrl, {
      includePromo,
      promoLockReason,
      includePageSpeed,
      byok,
      psiByokKey,
      cruxByokKey,
      crawlMode,
      onProgress,
    });

    // The weekly shared-key slot was reserved before the PSI call ran. If that call failed for a
    // reason that isn't the person's fault, give the slot back.
    if (consumedSharedPsiQuota && identity && result.pageSpeed?.attempted && !result.pageSpeed?.fetched) {
      await refundWeeklyFeatureUsage(identity.uid, "pagespeed");
    }

    // Powers the embeddable badge only (domain + score + date). Must be awaited.
    await saveLastAuditScore(result.url, result.overall);

    // Score-only history row (URL, owner uid, score) for My Sites and the admin list. Nothing else is stored.
    logAuditRecord({ url: result.url, uid: identity?.uid || null, score: result.overall }).catch(() => {});

    // The fix plan is signed, not stored. Auto-PR accepts it only from this user, for two hours.
    const secret = process.env.CAPTCHA_SECRET || "";
    const fixPlan = identity && secret.length >= 32 ? buildAutoFixPlan(result) : null;
    const autoFixToken = fixPlan ? signAutoFixToken(fixPlan, identity!.uid, secret) : null;

    waitUntil(sendAuditPush(identity?.uid, { hostname: safeHostname(result.url), ok: true, score: result.overall }));

    return {
      ok: true,
      body: {
        ...result,
        autoFixToken,
        _usage: { used, limit, remaining, plan },
        pageSpeedLockReason,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch and analyze the site.";
    // Failed runs write no document. They only bump the aggregate failure counter.
    recordAuditFailure();
    waitUntil(sendAuditPush(identity?.uid, { hostname: safeHostname(url), ok: false }));
    // Repeatedly pointing the auditor at internal/private addresses is an SSRF probe.
    if (/private or internal address|can't be audited/i.test(message)) {
      waitUntil(reportAbuse(req, identity, "ssrf_probe", 2, safeHostname(url)));
    }
    return { ok: false, status: 502, error: message };
  }
}

/**
 * POST /api/audit
 * Default: one JSON response with the full result (used by the API, the CLI, and the MCP server).
 * With `Accept: application/x-ndjson`: a stream of newline-delimited JSON. Progress lines look
 * like {"type":"progress","message","stage"}, then one {"type":"result","data"} or
 * {"type":"error","status","error"}. Progress comes from real milestones in the audit.
 */
export async function POST(req: NextRequest) {
  const resolved = await resolveAuditRequest(req);
  if (!resolved.ok) return resolved.response;
  const data = resolved.data;

  if ((req.headers.get("accept") || "").includes(NDJSON)) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (line: Record<string, unknown>) => controller.enqueue(encoder.encode(JSON.stringify(line) + "\n"));
        try {
          const outcome = await performAudit(req, data, (message, stage) =>
            send({ type: "progress", message, stage: typeof stage === "number" ? stage : null })
          );
          if (outcome.ok) send({ type: "result", data: outcome.body });
          else send({ type: "error", status: outcome.status, error: outcome.error });
        } catch {
          send({ type: "error", status: 502, error: "Failed to fetch and analyze the site." });
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: { "content-type": `${NDJSON}; charset=utf-8`, "cache-control": "no-store", "x-accel-buffering": "no" },
    });
  }

  const outcome = await performAudit(req, data);
  if (outcome.ok) return NextResponse.json(outcome.body);
  return NextResponse.json({ error: outcome.error }, { status: outcome.status });
}
