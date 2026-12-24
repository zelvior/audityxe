import { exchangeAuthorizationCode, refreshAccessToken, OAuthError } from "@/lib/mcp-oauth";
import { firestoreOAuthStore, firestoreRateStore } from "@/lib/mcp-oauth-store";
import { LIMITS, hitRateLimit, rateLimitHeaders } from "@/lib/mcp-ratelimit";
import { isUserAllowed } from "@/lib/mcp-deps";
import { MCP_RESOURCE } from "@/lib/mcp-config";
import { clientIp } from "@/lib/abuse/core";
import { adminDb } from "@/lib/firebase/admin";
import { guarded, jsonResponse, oauthErrorResponse, preflightResponse, readParams } from "@/lib/oauth-http";

// Token endpoint: authorization_code (with PKCE) and refresh_token (with rotation).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return preflightResponse();
}

async function handlePost(req: Request) {
  const rate = await hitRateLimit(firestoreRateStore(adminDb()), LIMITS.oauthTokenIp, clientIp(req));
  if (!rate.allowed) {
    return jsonResponse(
      { error: "rate_limited", error_description: "Too many token requests from this network." },
      429,
      { ...rateLimitHeaders(rate), "retry-after": String(rate.resetSeconds) }
    );
  }
  try {
    const params = await readParams(req);
    const store = firestoreOAuthStore(adminDb());
    let tokens;
    if (params.grant_type === "authorization_code") {
      tokens = await exchangeAuthorizationCode(store, params, MCP_RESOURCE);
    } else if (params.grant_type === "refresh_token") {
      tokens = await refreshAccessToken(store, params, undefined, isUserAllowed);
    } else {
      throw new OAuthError("unsupported_grant_type", "Unsupported grant_type.");
    }
    return jsonResponse(tokens, 200);
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const POST = guarded(handlePost);
