import { NextResponse } from "next/server";
import { getEffectivePrices } from "@/lib/site-config";
import { getKelviqRuntime } from "@/lib/kelviq-settings";

export const runtime = "nodejs";
// Read at request time (never prerendered at build — it needs Firestore). The
// Cache-Control header below lets the CDN absorb the traffic.
export const dynamic = "force-dynamic";

/** Public: the prices currently charged (admin override, else the default), and whether card checkout is offered. */
export async function GET() {
  const [p, kq] = await Promise.all([getEffectivePrices(), getKelviqRuntime()]);
  return NextResponse.json(
    { standard: p.standard, pro: p.pro, cardEnabled: kq.cardEnabled },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
  );
}
