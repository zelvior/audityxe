import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { paymentSiteUrl } from "@/lib/payment-site-url";
import { createCodeVerifier, codeChallengeS256, createOAuthStateId } from "@/lib/pkce";
import { saveOAuthState } from "@/lib/integrations/oauth-state";
import { buildOpenRouterAuthUrl } from "@/lib/integrations/openrouter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts the OpenRouter PKCE flow for the signed-in user and returns the URL to open. */
export async function POST(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const verifier = createCodeVerifier();
    const state = createOAuthStateId();
    await saveOAuthState({ id: state, uid: identity.uid, provider: "openrouter", verifier });
    const callbackUrl = `${paymentSiteUrl(req)}/api/integrations/openrouter/callback`;
    return NextResponse.json({ url: buildOpenRouterAuthUrl({ callbackUrl, challenge: codeChallengeS256(verifier), state }) });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't start the OpenRouter connection." }, { status: 500 });
  }
}
