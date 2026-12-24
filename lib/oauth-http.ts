// HTTP helpers shared by the OAuth routes: JSON responses, CORS for browser-based clients,
// and parsing of form-encoded or JSON request bodies.

import { OAuthError } from "./mcp-oauth";

export const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, mcp-protocol-version, mcp-session-id",
  "access-control-expose-headers": "WWW-Authenticate, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After",
};

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...CORS_HEADERS,
      ...headers,
    },
  });
}

export function oauthErrorResponse(err: unknown, headers: Record<string, string> = {}): Response {
  if (err instanceof OAuthError) {
    return jsonResponse({ error: err.code, error_description: err.message }, err.status === 302 ? 400 : err.status, headers);
  }
  return jsonResponse({ error: "server_error", error_description: "Unexpected error." }, 500, headers);
}

export function preflightResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** Reads a token-endpoint or registration body. Accepts form-encoded (RFC 6749) and JSON. */
export async function readParams(req: Request): Promise<Record<string, unknown>> {
  const type = (req.headers.get("content-type") || "").toLowerCase();
  try {
    if (type.includes("application/x-www-form-urlencoded")) {
      const text = await req.text();
      if (text.length > 16 * 1024) throw new OAuthError("invalid_request", "Request body is too large.");
      return Object.fromEntries(new URLSearchParams(text));
    }
    if (type.includes("application/json")) {
      const text = await req.text();
      if (text.length > 16 * 1024) throw new OAuthError("invalid_request", "Request body is too large.");
      const parsed = JSON.parse(text || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      return parsed as Record<string, unknown>;
    }
  } catch (err) {
    if (err instanceof OAuthError) throw err;
    throw new OAuthError("invalid_request", "Request body could not be parsed.");
  }
  throw new OAuthError("invalid_request", "Content-Type must be application/x-www-form-urlencoded or application/json.");
}

export function queryParams(req: Request): Record<string, string> {
  return Object.fromEntries(new URL(req.url).searchParams);
}

/**
 * Turns an unexpected backend failure (for example, Firestore unreachable) into a JSON 503
 * with Retry-After, instead of an opaque HTML 500. The gateway fails closed: nothing is served.
 */
export function guarded(handler: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (err) {
      // Log the error type only. Messages can contain project details.
      console.error("[mcp-oauth] backend error", err instanceof Error ? err.name : "unknown");
      return jsonResponse(
        { error: "temporarily_unavailable", error_description: "The service is temporarily unavailable. Try again shortly." },
        503,
        { "retry-after": "30" }
      );
    }
  };
}
