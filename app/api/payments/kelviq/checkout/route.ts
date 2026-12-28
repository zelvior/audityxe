import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { createKelviqCheckout, ensureKelviqCustomer, kelviqConfigError, PaidPlan } from "@/lib/kelviq";
import { getKelviqRuntime } from "@/lib/kelviq-settings";
import { paymentSiteUrl } from "@/lib/payment-site-url";
import { withDeadline, DEADLINE_MESSAGE } from "@/lib/deadline";
import { enforceAbuseControls, denyResponse } from "@/lib/abuse/enforce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UNAVAILABLE = "Card checkout is temporarily unavailable. Try crypto, or try again shortly.";
const SLOW = "Card checkout is taking longer than expected. Please try again, or pay with crypto.";
// The whole request has to answer inside maxDuration. If it doesn't, the platform stops the function
// and the browser gets a non-JSON 502/504. This budget covers every step, not just the Kelviq calls,
// so the route always answers in JSON first.
const REQUEST_BUDGET_MS = 22_000;

/**
 * Card checkout through Kelviq. The plan and price are chosen server-side. The client sends only
 * the plan id. We create the Kelviq customer first (keyed by our uid), then the hosted checkout.
 */
export async function POST(req: NextRequest) {
  const started = Date.now();
  try {
    return await withDeadline(checkout(req, started), REQUEST_BUDGET_MS, DEADLINE_MESSAGE);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: "Sign in to upgrade." }, { status: 401 });
    }
    // Operator detail goes to the logs only. It never reaches the browser.
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[kelviq/checkout] failed after ${Date.now() - started}ms:`, message);
    if (message === DEADLINE_MESSAGE) {
      return NextResponse.json({ error: SLOW }, { status: 504 });
    }
    return NextResponse.json({ error: UNAVAILABLE }, { status: 502 });
  }
}

async function checkout(req: NextRequest, started: number): Promise<NextResponse> {
  // Timing lines show in the Vercel runtime logs. They hold no secrets or customer data.
  const step = (name: string) => console.info(`[kelviq/checkout] ${name} at +${Date.now() - started}ms`);

  const configError = kelviqConfigError();
  if (configError) {
    console.error("[kelviq/checkout]", configError);
    return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
  }

  const identity = await requireAuth(req);
  step("auth");
  const gate = await enforceAbuseControls(req, { route: "payment", identity });
  step("abuse-check");
  if (!gate.allowed) return denyResponse(gate);

  const body = await req.json().catch(() => ({}));
  const plan: unknown = body?.plan;
  if (plan !== "standard" && plan !== "pro") {
    return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
  }

  const rt = await getKelviqRuntime();
  step("settings");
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

  const siteUrl = paymentSiteUrl(req);
  const uid = identity.uid;
  const email: string = identity.email;
  // Leave 1s of headroom so the Kelviq calls stop before the route deadline fires.
  const deadlineAt = started + REQUEST_BUDGET_MS - 1_000;
  await ensureKelviqCustomer({ uid, email, deadlineAt });
  step("kelviq-customer");
  const checkoutUrl = await createKelviqCheckout({
    plan: plan as PaidPlan,
    planIdentifier,
    uid,
    email,
    siteUrl,
    deadlineAt,
  });
  step("kelviq-checkout");
  return NextResponse.json({ checkoutUrl });
}
