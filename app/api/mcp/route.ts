import { handleHostedMcpRequest } from "@/lib/mcp-hosted";

// Stateless MCP endpoint (Streamable HTTP). Discovery tools only; audits run locally.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleHostedMcpRequest(req);
}

export async function GET(req: Request) {
  return handleHostedMcpRequest(req);
}

export async function DELETE(req: Request) {
  return handleHostedMcpRequest(req);
}
