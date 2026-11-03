import { NextRequest, NextResponse } from "next/server";
import { resolveApiKeyIdentity, ApiKeyError } from "@/lib/api-keys";
import { getUsageSnapshot } from "@/lib/rate-limit";
import { enforceAbuseControls, denyResponse, reportAbuse } from "@/lib/abuse/enforce";
import { DOWNLOADS } from "@/lib/downloads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mask = (email: string | null) => {
  if (!email || !email.includes("@")) return null;
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}${"*".repeat(Math.max(2, Math.min(local.length - 1, 6)))}@${domain}`;
};

/**
 * `audityxe login` / `audityxe whoami` and the VS Code extension call this to
 * check an API key before doing anything else. It returns who the key belongs
 * to (email masked), the plan, today's quota, and the newest CLI version so the
 * client can nudge an update. It never returns the key or anything secret.
 */
export async function GET(req: NextRequest) {
  const key = req.headers.get("x-api-key");
  if (!key) {
    return NextResponse.json({ error: "Missing x-api-key header. Create a key in Settings → API keys.", code: "NO_KEY" }, { status: 401 });
  }

  // Throttles key-guessing (per IP / device) before any Firestore lookup of the key.
  const gate = await enforceAbuseControls(req, { route: "whoami", identity: null, viaApiKey: true });
  if (!gate.allowed) return denyResponse(gate);

  try {
    const id = await resolveApiKeyIdentity(key);
    const usage = await getUsageSnapshot(id.uid).catch(() => null);
    return NextResponse.json(
      {
        ok: true,
        plan: "pro",
        label: id.label,
        keyPreview: id.keyPreview ? `…${id.keyPreview}` : null,
        email: mask(id.email),
        usage: usage ? { used: usage.used, limit: usage.limit, remaining: Math.max(0, usage.limit - usage.used) } : null,
        cli: { latest: DOWNLOADS.cli.version, minSupported: "2.0.0" },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof ApiKeyError) {
      reportAbuse(req, null, "bad_api_key", 1, "whoami").catch(() => {});
      return NextResponse.json({ error: err.message, code: "BAD_KEY" }, { status: 401 });
    }
    return NextResponse.json({ error: "Couldn't verify the key right now. Try again shortly." }, { status: 500 });
  }
}
