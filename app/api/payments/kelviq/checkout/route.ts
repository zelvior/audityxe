import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { createKelviqCheckout, ensureKelviqCustomer, kelviqConfigError, PaidPlan } from "@/lib/kelviq";
import { getKelviqRuntime } from "@/lib/kelviq-settings";
import { paymentSiteUrl } from "@/lib/payment-site-url";
import { enforceAbuseControls, denyResponse } from "@/lib/abuse/enforce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UNAVAILABLE = "Card checkout is temporarily unavailable. Try crypto, or try again shortly.";

/**
 * Card checkout through Kelviq. The plan and price are chosen server-side. The client sends only
 * the plan id. We create the Kelviq customer first (keyed by our uid), then the hosted checkout.
 */
export async function POST(req: NextRequest) {
  try {
    const configError = kelviqConfigError();
    if (configError) {
      console.error("[kelviq/checkout]", configError);
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }

    const identity = await requireAuth(req);
    const gate = await enforceAbuseControls(req, { route: "payment", identity });
    if (!gate.allowed) return denyResponse(gate);

    const body = await req.json().catch(() => ({}));
    const plan: unknown = body?.plan;
    if (plan !== "standard" && plan !== "pro") {
      return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
    }

    const rt = await getKelviqRuntime();
    if (!rt.cardEnabled) {
      return NextResponse.json({ error: "Card payments are paused right now. Please pay with crypto." }, { status: 503 });
    }
    const planIdentifier = rt.planIds[plan as PaidPlan];
    if (!planIdentifier) {
      console.error(`[kelviq/checkout] no plan identifier configured for ${plan}`);
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }

    if (!identity.email) {
      return NextResponse.json({ error: "Add an email address to your account to pay by card." }, { status: 400 });
    }

    await ensureKelviqCustomer({ uid: identity.uid, email: identity.email });
    const checkoutUrl = await createKelviqCheckout({
      plan: plan as PaidPlan,
      planIdentifier,
      uid: identity.uid,
      email: identity.email,
      siteUrl: paymentSiteUrl(req),
    });
    return NextResponse.json({ checkoutUrl });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: "Sign in to upgrade." }, { status: 401 });
    }
    // Operator detail goes to the logs only. It never reaches the browser.
    console.error("[kelviq/checkout] failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: UNAVAILABLE }, { status: 502 });
  }
}
