import { NextRequest, NextResponse } from "next/server";
import { runAudit } from "@/lib/analyze";
import { listWatchedSites, recentSnapshots, recordSnapshot } from "@/lib/competitor-store";
import { regressions } from "@/lib/competitors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

const MAX_SITES_PER_RUN = 3;

/**
 * Daily (vercel.json) snapshot of the overall score for each watched competitor, using a
 * fast audit with no promo or PageSpeed calls. Same CRON_SECRET protection as the other
 * crons. Reports any drop of 0.5+ points since the previous snapshot. Sites run one at a
 * time, and a failing site doesn't stop the rest.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const before = await recentSnapshots(30);
    const sites = await listWatchedSites(MAX_SITES_PER_RUN);
    const recorded: { host: string; score: number }[] = [];
    const failed: string[] = [];

    for (const site of sites) {
      try {
        const result = await runAudit(site.url, undefined, { includePromo: false, includePageSpeed: false, crawlMode: "fast" });
        await recordSnapshot(site.host, result.overall);
        recorded.push({ host: site.host, score: result.overall });
      } catch {
        failed.push(site.host);
      }
    }

    const after = await recentSnapshots(30);
    return NextResponse.json({
      ok: failed.length === 0,
      recorded,
      failed,
      regressions: regressions(before, after),
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Competitor run failed." }, { status: 500 });
  }
}
