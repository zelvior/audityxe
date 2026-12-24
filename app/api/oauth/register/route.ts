import { registerClient } from "@/lib/mcp-oauth";
import { firestoreOAuthStore, firestoreRateStore } from "@/lib/mcp-oauth-store";
import { LIMITS, hitRateLimit, rateLimitHeaders } from "@/lib/mcp-ratelimit";
import { clientIp } from "@/lib/abuse/core";
import { adminDb } from "@/lib/firebase/admin";
import { guarded, jsonResponse, oauthErrorResponse, preflightResponse, readParams } from "@/lib/oauth-http";

// Dynamic client registration (RFC 7591). MCP clients call this once to get a client_id.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return preflightResponse();
}

async function handlePost(req: Request) {
  const rate = await hitRateLimit(firestoreRateStore(adminDb()), LIMITS.oauthRegisterIp, clientIp(req));
  if (!rate.allowed) {
    return jsonResponse(
      { error: "rate_limited", error_description: "Too many client registrations from this network." },
      429,
      { ...rateLimitHeaders(rate), "retry-after": String(rate.resetSeconds) }
    );
  }
  try {
    const body = await readParams(req);
    const registered = await registerClient(firestoreOAuthStore(adminDb()), body);
    return jsonResponse(registered, 201);
  } catch (err) {
    return oauthErrorResponse(err);
  }
}

export const POST = guarded(handlePost);
