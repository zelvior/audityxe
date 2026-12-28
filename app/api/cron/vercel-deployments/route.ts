import { NextRequest, NextResponse } from "next/server";
import { runAudit } from "@/lib/analyze";
import { isRegression, alertText } from "@/lib/monitors";
import { shouldCheckDeployment, deploymentHost, deploymentAuditUrl } from "@/lib/vercel-checks";
import { latestProductionDeployment, vercelAccessToken } from "@/lib/integrations/vercel";
import { listVercelConnections, recordVercelCheck } from "@/lib/integrations/store";
import { sendPayloadToAccount } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_CONNECTIONS_PER_RUN = 10;
/** Each check is a full audit. Keep a run short enough for the function limit. */
const MAX_CHECKS_PER_RUN = 5;
const DROP_THRESHOLD = 0.5;

/**
 * Run by the Cloudflare Worker every 4 hours (cloudflare-worker/wrangler.toml). For each watched
 * Vercel project, audits the newest production deployment once, when it changes. A drop of 0.5 or
 * more since the previous check sends a push to the owner. CRON_SECRET protects the route.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const checked: { project: string; score: number; alerted: boolean }[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  let checks = 0;

  const connections = await listVercelConnections(MAX_CONNECTIONS_PER_RUN);
  for (const conn of connections) {
    let token: string;
    try {
      token = await vercelAccessToken(conn.installationId);
    } catch {
      // Uninstalled or refused. Skip the rest of this account; the user sees a reconnect prompt.
      failed.push(`installation ${conn.uid}`);
      continue;
    }
    for (const [projectId, project] of Object.entries(conn.projects)) {
      if (!project.watch) continue;
      if (checks >= MAX_CHECKS_PER_RUN) {
        skipped.push(project.name || projectId);
        continue;
      }
      try {
        const latest = await latestProductionDeployment(token, conn.teamId, projectId);
        if (!shouldCheckDeployment(project.lastDeploymentUid, latest?.uid)) continue;
        const host = latest ? deploymentHost(latest) : null;
        if (!latest || !host) {
          failed.push(project.name || projectId);
          continue;
        }
        checks++;
        const result = await runAudit(deploymentAuditUrl(host), undefined, { includePromo: false, includePageSpeed: false, crawlMode: "fast" });
        const score = result.overall;
        const alerted = isRegression(project.lastScore, score, DROP_THRESHOLD);
        await recordVercelCheck(conn.uid, projectId, { deploymentUid: latest.uid, score, url: host, at: new Date().toISOString() });
        checked.push({ project: project.name || projectId, score, alerted });
        if (alerted && project.lastScore != null) {
          await sendPayloadToAccount(conn.uid, {
            title: "A new deployment scored lower",
            body: alertText(host, project.lastScore, score),
            tag: `vercel-${projectId}`,
            url: "/connections",
          });
        }
      } catch {
        failed.push(project.name || projectId);
      }
    }
  }

  return NextResponse.json({ ok: failed.length === 0, checked, skipped, failed, connections: connections.length });
}
