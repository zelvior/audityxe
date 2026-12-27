import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { creditPayment } from "@/lib/payments";
import { PAID_PLANS } from "@/lib/nowpayments";
import { grantFromKelviqEvent, verifyKelviqSignature } from "@/lib/kelviq";
import { getKelviqRuntime } from "@/lib/kelviq-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Kelviq webhook. The signature is checked against the raw body before anything is parsed.
 * Only a paid checkout.completed event grants access. Crediting is idempotent on the checkout id,
 * so Kelviq's retries never add extra plan days.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.KELVIQ_WEBHOOK_SECRET || "";
  if (!secret) {
    // Ask Kelviq to retry later rather than silently dropping a real payment.
    console.error("[kelviq/webhook] KELVIQ_WEBHOOK_SECRET is not set");
    return NextResponse.json({ error: "Not configured." }, { status: 503 });
  }

  const raw = await req.text();
  if (raw.length > 64 * 1024) return NextResponse.json({ error: "Payload too large." }, { status: 413 });

  const ok = verifyKelviqSignature(
    raw,
    {
      id: req.headers.get("webhook-id"),
      timestamp: req.headers.get("webhook-timestamp"),
      signature: req.headers.get("webhook-signature"),
    },
    secret
  );
  if (!ok) {
    // Terse on purpose: never say which part of the check failed.
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let event: { type?: string; test?: boolean };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Malformed payload." }, { status: 400 });
  }

  const db = adminDb();
  const rt = await getKelviqRuntime(db);
  const grant = grantFromKelviqEvent(event, rt.acceptedPlanIds);
  if (!grant) {
    if (event.type === "checkout.completed" && event.test !== true) {
      console.warn("[kelviq/webhook] paid checkout not credited (unknown plan, unmatched customer, or not paid)");
    }
    // Acknowledge anything else so Kelviq stops retrying.
    return NextResponse.json({ ok: true, ignored: event.type ?? "unknown" });
  }

  try {
    await creditPayment(db, {
      paymentId: grant.paymentId,
      uid: grant.uid,
      plan: grant.plan,
      status: "paid",
      amountUsd: grant.amountUsd,
      orderId: grant.orderId,
      subscriptionId: null,
      days: PAID_PLANS[grant.plan].days,
      provider: "kelviq",
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[kelviq/webhook] credit failed:", err instanceof Error ? err.message : String(err));
    // 500 makes Kelviq retry, so a transient Firestore failure can't swallow a real payment.
    return NextResponse.json({ error: "Could not record payment." }, { status: 500 });
  }
}
