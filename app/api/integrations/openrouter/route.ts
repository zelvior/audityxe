import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { adminDb } from "@/lib/firebase/admin";
import { removeByokKey } from "@/lib/user-settings";
import { OPENROUTER_BASE_URL } from "@/lib/integrations/openrouter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Connection status for the connections page. */
export async function GET(req: NextRequest) {
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const snap = await adminDb().collection("users").doc(identity.uid).get();
    const byok = snap.data()?.byok as { baseUrl?: string | null } | undefined;
    return NextResponse.json({ connected: byok?.baseUrl === OPENROUTER_BASE_URL });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't load the connection." }, { status: 500 });
  }
}

/** Disconnects OpenRouter. Removes the key only if it is the OpenRouter key, never a hand-entered BYOK key. */
export async function DELETE(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const snap = await adminDb().collection("users").doc(identity.uid).get();
    const byok = snap.data()?.byok as { baseUrl?: string | null } | undefined;
    if (byok?.baseUrl === OPENROUTER_BASE_URL) await removeByokKey(identity.uid);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't disconnect." }, { status: 500 });
  }
}
