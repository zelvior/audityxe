import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { createOwnApiKey, listOwnApiKeys, ApiKeyError, MAX_ACTIVE_KEYS_PER_USER } from "@/lib/api-keys";
import { getUserPlan } from "@/lib/rate-limit";
import { enforceAbuseControls, denyResponse } from "@/lib/abuse/enforce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (err: unknown, fallback: string) => {
  if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof ApiKeyError) return NextResponse.json({ error: err.message }, { status: 400 });
  return NextResponse.json({ error: err instanceof Error ? err.message : fallback }, { status: 500 });
};

/** The signed-in user's own keys (labels and last 4 characters only) plus whether they can create more. */
export async function GET(req: NextRequest) {
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const [plan, keys] = await Promise.all([getUserPlan(identity.uid), listOwnApiKeys(identity.uid)]);
    const live = keys.filter((k) => !k.revoked).length;
    return NextResponse.json(
      { plan, eligible: plan === "pro", keys, maxKeys: MAX_ACTIVE_KEYS_PER_USER, canCreate: plan === "pro" && live < MAX_ACTIVE_KEYS_PER_USER },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return fail(err, "Failed to load API keys.");
  }
}

/** Creates a key for the signed-in Pro user. The raw key is in this response only — it can never be shown again. */
export async function POST(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const gate = await enforceAbuseControls(req, { route: "apikeys", identity });
    if (!gate.allowed) return denyResponse(gate);
    const body = await req.json().catch(() => ({}));
    const { rawKey, doc } = await createOwnApiKey({ uid: identity.uid, email: identity.email, label: typeof body?.label === "string" ? body.label : "" });
    return NextResponse.json({ rawKey, key: { id: doc.id, label: doc.label, keyPreview: doc.keyPreview, createdAt: doc.createdAt } }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return fail(err, "Failed to create the API key.");
  }
}
