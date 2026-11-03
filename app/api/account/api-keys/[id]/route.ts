import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { revokeOwnApiKey, ApiKeyError } from "@/lib/api-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Permanently revokes one of the caller's own keys. */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const id = decodeURIComponent(params.id || "");
    if (!/^[a-f0-9]{64}$/.test(id)) return NextResponse.json({ error: "Key not found." }, { status: 404 });
    await revokeOwnApiKey(identity.uid, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    if (err instanceof ApiKeyError) return NextResponse.json({ error: err.message }, { status: 404 });
    return NextResponse.json({ error: err instanceof Error ? err.message : "Failed to revoke." }, { status: 500 });
  }
}
