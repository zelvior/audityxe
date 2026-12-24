// Gatekeeper for the hosted MCP endpoint. Every request passes these checks, in order:
//   1. Per-IP rate limit (applies to unauthenticated traffic too).
//   2. A valid OAuth access token for this resource. Otherwise 401 with WWW-Authenticate.
//   3. The account is still allowed (not banned or suspended). Otherwise the session is revoked.
//   4. Per-user rate limit.
// Only then is the request handed to the MCP transport.

import { LIMITS, hitRateLimit, rateLimitHeaders, type RateStore } from "./mcp-ratelimit";
import { verifyAccessToken, TokenError, systemClock, type Clock, type OAuthStore } from "./mcp-oauth";
import { jsonResponse } from "./oauth-http";

export interface GatewayDeps {
  store: OAuthStore;
  rate: RateStore;
  /** Canonical issuer, for example https://audityxe.xyz. */
  issuer: string;
  /** The MCP resource, used as the token audience. */
  resource: string;
  clock?: Clock;
  ipOf: (req: Request) => string;
  isUserAllowed: (uid: string) => Promise<boolean>;
}

export function resourceMetadataUrl(issuer: string): string {
  return `${issuer}/.well-known/oauth-protected-resource/api/mcp`;
}

function challenge(issuer: string, error?: string, description?: string): string {
  const parts = [`Bearer resource_metadata="${resourceMetadataUrl(issuer)}"`, 'scope="mcp"'];
  if (error) parts.push(`error="${error}"`);
  if (description) parts.push(`error_description="${description.replace(/"/g, "'")}"`);
  return parts.join(", ");
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export async function handleGatewayRequest(
  req: Request,
  deps: GatewayDeps,
  transport: (req: Request) => Promise<Response>
): Promise<Response> {
  const clock = deps.clock ?? systemClock;
  const now = clock.now();

  const ip = await hitRateLimit(deps.rate, LIMITS.mcpIp, deps.ipOf(req), now);
  if (!ip.allowed) {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32029, message: "Too many requests from this network. Try again shortly." }, id: null },
      429,
      { ...rateLimitHeaders(ip), "retry-after": String(ip.resetSeconds) }
    );
  }

  const token = bearerToken(req);
  if (!token) {
    return jsonResponse(
      { error: "unauthorized", error_description: "Sign in with OAuth to use this server." },
      401,
      { "www-authenticate": challenge(deps.issuer), ...rateLimitHeaders(ip) }
    );
  }

  let verified;
  try {
    verified = await verifyAccessToken(deps.store, token, deps.resource, clock);
  } catch (err) {
    const message = err instanceof TokenError ? err.message : "The access token is invalid.";
    return jsonResponse(
      { error: "invalid_token", error_description: message },
      401,
      { "www-authenticate": challenge(deps.issuer, "invalid_token", message), ...rateLimitHeaders(ip) }
    );
  }

  if (!(await deps.isUserAllowed(verified.uid))) {
    // The account was banned or suspended after sign-in. Revoke the session right away.
    await deps.store.revokeFamily(verified.familyId);
    const message = "This account can no longer use the MCP server.";
    return jsonResponse(
      { error: "invalid_token", error_description: message },
      401,
      { "www-authenticate": challenge(deps.issuer, "invalid_token", message), ...rateLimitHeaders(ip) }
    );
  }

  const user = await hitRateLimit(deps.rate, LIMITS.mcpUser, verified.uid, now);
  if (!user.allowed) {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32029, message: "Rate limit reached for this account. Try again shortly." }, id: null },
      429,
      { ...rateLimitHeaders(user), "retry-after": String(user.resetSeconds) }
    );
  }

  const res = await transport(req);
  // Rewrap so the rate-limit headers are attached while the body (possibly a stream) passes through unchanged.
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(rateLimitHeaders(user))) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
