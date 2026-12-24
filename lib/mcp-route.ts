// Builds the Next.js route handlers for /api/mcp. Dependencies are injected so tests can run the
// full gateway (auth, rate limits, transport) against in-memory stores.

import { handleHostedMcpRequest } from "./mcp-hosted";
import { handleGatewayRequest, type GatewayDeps } from "./mcp-gateway";
import { guarded } from "./oauth-http";

export function createMcpRoute(getDeps: () => GatewayDeps) {
  const handle = guarded((req: Request) => handleGatewayRequest(req, getDeps(), (r) => handleHostedMcpRequest(r)));
  return { POST: handle, GET: handle, DELETE: handle };
}
