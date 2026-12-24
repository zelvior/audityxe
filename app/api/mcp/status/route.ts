import { getMcpStatus } from "@/lib/mcp-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const status = await getMcpStatus();
  return Response.json(status, { headers: { "cache-control": "no-store" } });
}
