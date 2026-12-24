import { protectedResourceDocument } from "@/lib/well-known";
import { jsonResponse } from "@/lib/oauth-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return jsonResponse(protectedResourceDocument(), 200, { "cache-control": "public, max-age=300" });
}
