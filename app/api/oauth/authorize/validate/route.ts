import { OAuthError } from "@/lib/mcp-oauth";
import { firestoreOAuthStore, firestoreRateStore } from "@/lib/mcp-oauth-store";
import { LIMITS, hitRateLimit, rateLimitHeaders } from "@/lib/mcp-ratelimit";
import { clientIp } from "@/lib/abuse/core";
import { adminDb } from "@/lib/firebase/admin";
import { guarded, jsonResponse, oauthErrorResponse, queryParams } from "@/lib/oauth-http";
import { consentErrorRedirect, pickAuthorizationParams, validateForConsent } from "@/lib/oauth-consent";

// Lets the consent page show what it is asking the user to approve. Requires no sign-in.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGet(req: Request) {
  const rate = await hitRateLimit(firestoreRateStore(adminDb()), LIMITS.oauthTokenIp, clientIp(req));
  if (!rate.allowed) {
    return jsonResponse({ error: "rate_limited" }, 429, { ...rateLimitHeaders(rate), "retry-after": String(rate.resetSeconds) });
  }
  const params = pickAuthorizationParams(queryParams(req));
  try {
    const v = await validateForConsent(firestoreOAuthStore(adminDb()), params);
    return jsonResponse({
      client_name: v.client.clientName,
      redirect_uri: v.redirectUri,
      redirect_host: new URL(v.redirectUri).host,
      scope: v.scope,
      resource: v.resource,
    });
  } catch (err) {
    const redirect = consentErrorRedirect(err, params);
    if (err instanceof OAuthError) {
      return jsonResponse({ error: err.code, error_description: err.message, redirect }, err.status === 302 ? 400 : err.status);
    }
    return oauthErrorResponse(err);
  }
}

export const GET = guarded(handleGet);
