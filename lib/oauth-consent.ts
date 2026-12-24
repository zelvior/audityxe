// Shared logic for the consent endpoints: rebuilds the authorization request from the query or body
// and validates it again on approval, so the consent screen and the approval cannot disagree.

import { validateAuthorizationRequest, buildRedirect, OAuthError, type AuthorizationParams, type OAuthStore } from "./mcp-oauth";
import { MCP_RESOURCE } from "./mcp-config";

const FIELDS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export function pickAuthorizationParams(source: Record<string, unknown>): AuthorizationParams {
  const out: AuthorizationParams = {};
  for (const f of FIELDS) {
    const v = source[f];
    if (typeof v === "string") out[f] = v;
  }
  return out;
}

export async function validateForConsent(store: OAuthStore, params: AuthorizationParams) {
  return validateAuthorizationRequest(store, params, MCP_RESOURCE);
}

/** Maps a validation failure to a response. Redirectable errors go back to the client, others stay here. */
export function consentErrorRedirect(err: unknown, params: AuthorizationParams): string | null {
  if (!(err instanceof OAuthError) || !err.redirectable || !params.redirect_uri) return null;
  return buildRedirect(params.redirect_uri, {
    error: err.code,
    error_description: err.message,
    state: params.state ?? null,
  });
}
