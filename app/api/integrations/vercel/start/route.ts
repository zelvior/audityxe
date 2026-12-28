import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { createOAuthStateId } from "@/lib/pkce";
import { saveOAuthState } from "@/lib/integrations/oauth-state";
import { buildVercelInstallUrl } from "@/lib/integrations/vercel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts the Vercel integration install for the signed-in user and returns the URL to open. */
export async function POST(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  const slug = process.env.VERCEL_INTEGRATION_SLUG || "";
  if (!slug || !process.env.VERCEL_CLIENT_ID || !process.env.VERCEL_CLIENT_SECRET) {
    return NextResponse.json({ error: "The Vercel integration isn't configured yet." }, { status: 503 });
  }
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const state = createOAuthStateId();
    await saveOAuthState({ id: state, uid: identity.uid, provider: "vercel" });
    return NextResponse.json({ url: buildVercelInstallUrl(slug, state) });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't start the Vercel connection." }, { status: 500 });
  }
}
