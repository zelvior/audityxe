import { revokeToken, OAuthError } from "@/lib/mcp-oauth";
import { firestoreOAuthStore, firestoreRateStore } from "@/lib/mcp-oauth-store";
import { LIMITS, hitRateLimit, rateLimitHeaders } from "@/lib/mcp-ratelimit";
import { clientIp } from "@/lib/abuse/core";
import { adminDb } from "@/lib/firebase/admin";
import { guarded, jsonResponse, oauthErrorResponse, preflightResponse, readParams } from "@/lib/oauth-http";

// Token revocation (RFC 7009). Revokes the whole session the token belongs to.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return preflightResponse();
}

async function handlePost(req: Request) {
  const rate = await hitRateLimit(firestoreRateStore(adminDb()), LIMITS.oauthTokenIp, clientIp(req));
  if (!rate.allowed) {
    return jsonResponse({ error: "rate_limited" }, 429, { ...rateLimitHeaders(rate), "retry-after": String(rate.resetSeconds) });
  }
  try {
    const params = await readParams(req);
    if (typeof params.token !== "string" || !params.token) throw new OAuthError("invalid_request", "token is required.");
    await revokeToken(firestoreOAuthStore(adminDb()), params.token);
    return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const POST = guarded(handlePost);
