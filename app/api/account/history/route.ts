import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { listUserAudits } from "@/lib/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Returns the signed-in user's hosted "My Sites" score history from Firestore
 * (grouped by hostname with chronological score timelines and trend deltas).
 */
export async function GET(req: NextRequest) {
  try {
    const identity = await requireAuth(req);
    const history = await listUserAudits(identity.uid);
    return NextResponse.json(history);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : "Failed to load audit history.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
