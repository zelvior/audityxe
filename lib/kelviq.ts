import { createHmac, timingSafeEqual } from "node:crypto";
import { DEADLINE_MESSAGE } from "./deadline";

// Kelviq is the card-payment provider (merchant of record). NOWPayments stays the crypto
// provider. A Kelviq purchase grants the same 30-day plan period as a crypto invoice, so both
// go through the same creditPayment path. Access is granted only by the signed webhook.

export type PaidPlan = "standard" | "pro";
export const KELVIQ_TOLERANCE_SEC = 300;

export type KelviqEnv = Record<string, string | undefined>;

/** Null when the server side can create checkouts, otherwise a short operator-facing reason. */
export function kelviqConfigError(env: KelviqEnv = process.env): string | null {
  if (!env.KELVIQ_SERVER_API_KEY) return "Kelviq is not configured (missing KELVIQ_SERVER_API_KEY).";
  return null;
}

/** Environment fallback for plan identifiers. Admin settings (config/payments) take precedence. */
export function kelviqEnvPlanIds(env: KelviqEnv = process.env): Record<PaidPlan, string | null> {
  const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
  return { standard: clean(env.KELVIQ_PLAN_STANDARD), pro: clean(env.KELVIQ_PLAN_PRO) };
}

export function kelviqBaseUrl(env: KelviqEnv = process.env): string {
  return env.KELVIQ_ENV === "production" ? "https://api.kelviq.com" : "https://sandboxapi.kelviq.com";
}

/** Maps a Kelviq plan identifier back to our plan id, against every accepted identifier. */
export function paidPlanForIdentifier(
  identifier: unknown,
  accepted: Record<PaidPlan, string[]>
): PaidPlan | null {
  if (typeof identifier !== "string" || !identifier) return null;
  if (accepted.standard.includes(identifier)) return "standard";
  if (accepted.pro.includes(identifier)) return "pro";
  return null;
}

const KELVIQ_CALL_TIMEOUT_MS = 7_000;

/**
 * Per-call timeout that never runs past the shared checkout deadline. The checkout makes up to
 * three Kelviq calls, and before this each one got its own full timeout, so together they could
 * outlast the route budget.
 */
export function kelviqCallTimeoutMs(deadlineAt: number | undefined, now: number = Date.now()): number {
  if (deadlineAt === undefined) return KELVIQ_CALL_TIMEOUT_MS;
  const left = deadlineAt - now;
  if (left <= 0) throw new Error(DEADLINE_MESSAGE);
  return Math.min(KELVIQ_CALL_TIMEOUT_MS, left);
}

async function kelviqFetch(
  env: KelviqEnv,
  apiKey: string,
  method: "GET" | "POST",
  path: string,
  body: unknown,
  fetchFn: typeof fetch,
  deadlineAt?: number
): Promise<Response> {
  try {
    return await fetchFn(`${kelviqBaseUrl(env)}/api/v1${path}`, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(kelviqCallTimeoutMs(deadlineAt)),
      redirect: "error",
    });
  } catch (err) {
    // A timeout is a slow provider, not an outage. Report it as the deadline so the route answers "slow".
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new Error(DEADLINE_MESSAGE);
    throw err;
  }
}

/**
 * Makes sure a Kelviq customer exists for our user id before checkout, as Kelviq's docs
 * recommend. Existing customers are left as they are. Never throws on "already exists".
 */
export async function ensureKelviqCustomer(
  input: { uid: string; email: string; deadlineAt?: number },
  env: KelviqEnv = process.env,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  const apiKey = env.KELVIQ_SERVER_API_KEY;
  if (!apiKey) throw new Error("Kelviq is not configured.");
  const id = encodeURIComponent(input.uid);
  const found = await kelviqFetch(env, apiKey, "GET", `/customers/${id}/`, undefined, fetchFn, input.deadlineAt);
  if (found.ok) return;
  if (found.status !== 404) throw new Error(`Kelviq customer lookup failed with HTTP ${found.status}.`);

  const created = await kelviqFetch(
    env,
    apiKey,
    "POST",
    "/customers/",
    { customer_id: input.uid, email: input.email },
    fetchFn,
    input.deadlineAt
  );
  // 409 means another request created it first, which is fine.
  if (!created.ok && created.status !== 409) {
    throw new Error(`Kelviq customer creation failed with HTTP ${created.status}.`);
  }
}

export interface KelviqCheckoutInput {
  plan: PaidPlan;
  planIdentifier: string;
  uid: string;
  email: string;
  siteUrl: string;
  /** Epoch ms after which no more Kelviq calls may start or finish. Omit outside the checkout route. */
  deadlineAt?: number;
}

/**
 * Creates a hosted Kelviq checkout for a one-time plan period and returns its URL. The uid is the
 * customer id, so the webhook can credit the right account. Throws with a generic message; the
 * route logs the operator detail.
 */
export async function createKelviqCheckout(
  input: KelviqCheckoutInput,
  env: KelviqEnv = process.env,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const apiKey = env.KELVIQ_SERVER_API_KEY;
  if (!apiKey || !input.planIdentifier) throw new Error("Kelviq is not configured.");

  const body = {
    plan_identifier: input.planIdentifier,
    charge_period: "ONE_TIME",
    customer_id: input.uid,
    email: input.email,
    success_url: `${input.siteUrl}/payment/status?method=card`,
    cancel_url: `${input.siteUrl}/pricing?checkout=cancelled`,
    metadata: { uid: input.uid, plan: input.plan, source: "audityxe" },
  };

  const res = await kelviqFetch(env, apiKey, "POST", "/checkout/", body, fetchFn, input.deadlineAt);
  if (!res.ok) throw new Error(`Kelviq checkout creation failed with HTTP ${res.status}.`);
  const data = (await res.json()) as { checkoutUrl?: unknown; checkout_url?: unknown };
  const url =
    typeof data.checkoutUrl === "string" ? data.checkoutUrl : typeof data.checkout_url === "string" ? data.checkout_url : null;
  if (!url || !/^https:\/\//.test(url)) throw new Error("Kelviq returned no checkout URL.");
  return url;
}

/**
 * Verifies a Kelviq webhook: HMAC-SHA256 over `${id}.${timestamp}.${rawBody}` with the endpoint
 * secret, in `webhook-signature` as `v1,<hex>` (space-separated during key rotation), with a
 * 5-minute timestamp window. Uses the exact raw body. Never throws.
 */
export function verifyKelviqSignature(
  rawBody: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secret) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSec - Number(timestamp)) > KELVIQ_TOLERANCE_SEC) return false;

  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.${rawBody}`, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");
  return signature.split(" ").some((part) => {
    const comma = part.indexOf(",");
    if (comma < 0 || part.slice(0, comma) !== "v1") return false;
    const given = Buffer.from(part.slice(comma + 1), "hex");
    return given.length === expectedBuf.length && timingSafeEqual(given, expectedBuf);
  });
}

export interface KelviqGrant {
  paymentId: string;
  uid: string;
  plan: PaidPlan;
  amountUsd: number;
  orderId: string;
}

/**
 * Turns a verified webhook event into a plan grant, or null when it is not a paid one-time
 * checkout we can credit. Test events never grant access.
 */
export function grantFromKelviqEvent(event: unknown, accepted: Record<PaidPlan, string[]>): KelviqGrant | null {
  if (!event || typeof event !== "object") return null;
  const e = event as { type?: unknown; test?: unknown; data?: { object?: unknown } };
  if (e.type !== "checkout.completed" || e.test === true) return null;
  const obj = e.data?.object as Record<string, any> | undefined;
  if (!obj || typeof obj !== "object") return null;
  if (obj.status !== "success" || typeof obj.id !== "string" || !obj.id) return null;

  const plan = paidPlanForIdentifier(obj.plan?.identifier, accepted);
  if (!plan) return null;

  const metaUid = typeof obj.metadata?.uid === "string" ? obj.metadata.uid : null;
  // `customer.customer_id` is our uid. The top-level `customer_id` is Kelviq's own UUID.
  const customerUid = typeof obj.customer?.customer_id === "string" ? obj.customer.customer_id : null;
  if (!metaUid || metaUid.length > 128) return null;
  if (customerUid !== metaUid) return null; // the session must belong to the uid we set

  const amount = Number(obj.amount);
  return {
    paymentId: `kelviq_${obj.id}`,
    uid: metaUid,
    plan,
    amountUsd: Number.isFinite(amount) && amount > 0 ? amount : 0,
    orderId: obj.id,
  };
}
