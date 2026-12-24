import { authorizationServerDocument } from "@/lib/well-known";
import { jsonResponse } from "@/lib/oauth-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return jsonResponse(authorizationServerDocument(), 200, { "cache-control": "public, max-age=300" });
}
