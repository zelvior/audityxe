import { NextRequest, NextResponse } from "next/server";
import { verifyBadge } from "@/lib/badge-signing";

// Public badge check: GET /api/badge/verify?token=... returns whether the badge was issued by us,
// is unaltered, and is still within its lifetime. Needs BADGE_SIGNING_SECRET on the server.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(req: NextRequest) {
  const secret = process.env.BADGE_SIGNING_SECRET;
  if (!secret || secret.length < 32) {
    return NextResponse.json({ error: "Badge verification is not configured." }, { status: 503, headers: NO_STORE });
  }
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (token.length === 0 || token.length > 2000) {
    return NextResponse.json({ valid: false, reason: "malformed" }, { status: 400, headers: NO_STORE });
  }
  const result = verifyBadge(token, secret);
  if (!result.ok) {
    return NextResponse.json({ valid: false, reason: result.reason }, { status: 200, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      valid: true,
      host: result.payload.host,
      score: result.payload.score,
      issuedAt: new Date(result.payload.issuedAt).toISOString(),
    },
    { status: 200, headers: NO_STORE }
  );
}
