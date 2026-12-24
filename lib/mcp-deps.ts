// Production wiring for the MCP gateway and OAuth routes. Tests build their own deps instead.

import { OAUTH_ISSUER, MCP_RESOURCE } from "./mcp-config";
import { adminAuth, adminDb } from "./firebase/admin";
import { firestoreOAuthStore, firestoreRateStore } from "./mcp-oauth-store";
import { getModerationStatus } from "./user-moderation";
import { isAdminEmail } from "./admin-email";
import { clientIp } from "./abuse/core";
import type { GatewayDeps } from "./mcp-gateway";

export { OAUTH_ISSUER, MCP_RESOURCE };

/**
 * An account may use the MCP server only while its moderation status is active.
 * Verified admins are exempt, matching requireAuth in lib/auth-server.ts. The admin lookup
 * only runs when the status is not active, so normal requests stay cheap.
 */
export async function isUserAllowed(uid: string): Promise<boolean> {
  const info = await getModerationStatus(uid);
  if (info.status === "active") return true;
  const user = await adminAuth().getUser(uid).catch(() => null);
  return !!user && !!user.emailVerified && isAdminEmail(user.email ?? null);
}

export function prodGatewayDeps(): GatewayDeps {
  return {
    store: firestoreOAuthStore(adminDb()),
    rate: firestoreRateStore(adminDb()),
    issuer: OAUTH_ISSUER,
    resource: MCP_RESOURCE,
    ipOf: clientIp,
    isUserAllowed,
  };
}
