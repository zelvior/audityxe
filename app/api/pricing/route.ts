import { NextResponse } from "next/server";
import { getEffectivePrices } from "@/lib/site-config";
import { getPlanCatalog } from "@/lib/plan-catalog";

export const runtime = "nodejs";
// Read at request time (never prerendered at build — it needs Firestore). The
// Cache-Control header below lets the CDN absorb the traffic.
export const dynamic = "force-dynamic";

/** Public: current prices and plan copy (admin-edited or default). */
export async function GET() {
  const [p, plans] = await Promise.all([getEffectivePrices(), getPlanCatalog()]);
  return NextResponse.json(
    { standard: p.standard, pro: p.pro, plans },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
  );
}
