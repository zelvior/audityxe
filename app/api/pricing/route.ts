import { NextResponse } from "next/server";
import { getEffectivePrices } from "@/lib/site-config";
import { getKelviqRuntime } from "@/lib/kelviq-settings";
import { getPlanCatalog } from "@/lib/plan-catalog";

export const runtime = "nodejs";
// Read at request time (never prerendered at build — it needs Firestore). The
// Cache-Control header below lets the CDN absorb the traffic.
export const dynamic = "force-dynamic";

/** Public: current prices, plan copy (admin-edited or default), and whether card checkout is offered. */
export async function GET() {
  const [p, kq, plans] = await Promise.all([getEffectivePrices(), getKelviqRuntime(), getPlanCatalog()]);
  return NextResponse.json(
    { standard: p.standard, pro: p.pro, cardEnabled: kq.cardEnabled, plans },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
  );
}
