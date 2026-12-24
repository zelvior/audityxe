import { NextRequest } from "next/server";
import { issueAuthorizationCode, buildRedirect, OAuthError } from "@/lib/mcp-oauth";
import { firestoreOAuthStore, firestoreRateStore } from "@/lib/mcp-oauth-store";
import { LIMITS, hitRateLimit, rateLimitHeaders } from "@/lib/mcp-ratelimit";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { guarded, jsonResponse, oauthErrorResponse, readParams } from "@/lib/oauth-http";
import { consentErrorRedirect, pickAuthorizationParams, validateForConsent } from "@/lib/oauth-consent";
import { adminDb } from "@/lib/firebase/admin";

// Consent approval. The signed-in user's Firebase ID token authorizes the request. The browser
// sends it as a Bearer header, not a cookie, so cross-site forms cannot trigger this.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePost(req: Request) {
  let identity;
  try {
    identity = await requireAuth(req as NextRequest);
  } catch (err) {
    if (err instanceof AuthError) {
      return jsonResponse({ error: "unauthorized", error_description: err.message, code: err.code ?? null }, err.status);
    }
    return oauthErrorResponse(err);
  }

  const rate = await hitRateLimit(firestoreRateStore(adminDb()), LIMITS.oauthApproveUser, identity.uid);
  if (!rate.allowed) {
    return jsonResponse({ error: "rate_limited", error_description: "Too many approvals. Try again shortly." }, 429, rateLimitHeaders(rate));
  }

  let body;
  try {
    body = await readParams(req);
  } catch (err) {
    return oauthErrorResponse(err);
  }
  const params = pickAuthorizationParams(body);
  const store = firestoreOAuthStore(adminDb());
  try {
    const approved = await validateForConsent(store, params);
    if (body.decision === "deny") {
      return jsonResponse({ redirect: buildRedirect(approved.redirectUri, { error: "access_denied", state: approved.state }) });
    }
    if (body.decision !== "approve") throw new OAuthError("invalid_request", "decision must be approve or deny.");
    const code = await issueAuthorizationCode(store, approved, identity.uid);
    return jsonResponse({ redirect: buildRedirect(approved.redirectUri, { code, state: approved.state }) });
  } catch (err) {
    const redirect = consentErrorRedirect(err, params);
    if (redirect) return jsonResponse({ redirect });
    return oauthErrorResponse(err);
  }
}

export const POST = guarded(handlePost);
