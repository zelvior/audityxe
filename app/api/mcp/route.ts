import { createMcpRoute } from "@/lib/mcp-route";
import { prodGatewayDeps } from "@/lib/mcp-deps";

// Hosted MCP endpoint. Every request needs an OAuth access token, passes a rate limit,
// and is then handed to the stateless MCP transport. Discovery tools only; audits run locally.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const route = createMcpRoute(prodGatewayDeps);
export const POST = route.POST;
export const GET = route.GET;
export const DELETE = route.DELETE;
