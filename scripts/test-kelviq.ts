import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  verifyKelviqSignature,
  grantFromKelviqEvent,
  kelviqConfigError,
  createKelviqCheckout,
  ensureKelviqCustomer,
  kelviqCallTimeoutMs,
  paidPlanForIdentifier,
  kelviqBaseUrl,
  KelviqEnv,
} from "../lib/kelviq";
import { validateKelviqSettings, resolveKelviqSettings } from "../lib/kelviq-settings";

const env: KelviqEnv = { KELVIQ_SERVER_API_KEY: "kq_test_key", KELVIQ_ENV: "production" };
const accepted = { standard: ["standard"], pro: ["pro"] };
const secret = "kq_whsec_test";
const now = 1_800_000_000;

function sign(id: string, ts: number, body: string, key = secret) {
  return "v1," + createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("hex");
}

// --- signature ---
const body = JSON.stringify({ type: "checkout.completed" });
const good = { id: "msg_1", timestamp: String(now), signature: sign("msg_1", now, body) };
assert.equal(verifyKelviqSignature(body, good, secret, now), true, "valid signature accepted");
assert.equal(verifyKelviqSignature(body + " ", good, secret, now), false, "altered body rejected");
assert.equal(verifyKelviqSignature(body, good, "other", now), false, "wrong secret rejected");
assert.equal(verifyKelviqSignature(body, { ...good, timestamp: String(now - 301) }, secret, now), false, "stale rejected");
assert.equal(verifyKelviqSignature(body, { ...good, timestamp: String(now + 301) }, secret, now), false, "future rejected");
assert.equal(verifyKelviqSignature(body, { ...good, signature: null }, secret, now), false, "missing signature rejected");
assert.equal(verifyKelviqSignature(body, { ...good, id: null }, secret, now), false, "missing id rejected");
assert.equal(verifyKelviqSignature(body, { ...good, timestamp: "abc" }, secret, now), false, "non-numeric timestamp rejected");
assert.equal(verifyKelviqSignature(body, { ...good, signature: `v1,deadbeef ${good.signature}` }, secret, now), true, "rotation: any listed signature passes");
assert.equal(verifyKelviqSignature(body, { ...good, signature: good.signature.replace("v1,", "v2,") }, secret, now), false, "unknown version rejected");

// --- grants ---
const paid = {
  type: "checkout.completed",
  data: {
    object: {
      id: "cs_123",
      status: "success",
      amount: 5,
      plan: { identifier: "standard" },
      customer: { customer_id: "uid_abc" },
      customer_id: "kelviq-internal-uuid",
      metadata: { uid: "uid_abc" },
    },
  },
};
const g = grantFromKelviqEvent(paid, accepted);
assert.ok(g, "paid standard checkout grants");
assert.equal(g!.uid, "uid_abc");
assert.equal(g!.plan, "standard");
assert.equal(g!.paymentId, "kelviq_cs_123");
assert.equal(g!.amountUsd, 5);

const withAccepted = (obj: Record<string, any>) => ({ ...paid, data: { object: { ...paid.data.object, ...obj } } });
assert.equal(grantFromKelviqEvent({ ...paid, test: true }, accepted), null, "test events never grant");
assert.equal(grantFromKelviqEvent({ ...paid, type: "checkout.created" }, accepted), null, "non-completed events ignored");
assert.equal(grantFromKelviqEvent(withAccepted({ status: "pending" }), accepted), null, "unpaid does not grant");
assert.equal(grantFromKelviqEvent(withAccepted({ plan: { identifier: "unknown" } }), accepted), null, "unknown plan does not grant");
assert.equal(grantFromKelviqEvent(withAccepted({ metadata: { uid: "someone_else" } }), accepted), null, "uid mismatch does not grant");
assert.equal(grantFromKelviqEvent(withAccepted({ metadata: undefined }), accepted), null, "missing uid does not grant");
assert.equal(grantFromKelviqEvent(withAccepted({ customer: undefined }), accepted), null, "missing customer uid does not grant");
assert.equal(grantFromKelviqEvent(withAccepted({ customer: { customer_id: "uid_other" } }), accepted), null, "customer mismatch does not grant");
// Admin changed the identifier: the previous one still credits in-flight purchases.
const rotatedAccepted = { standard: ["standard-v2", "standard"], pro: ["pro"] };
assert.ok(grantFromKelviqEvent(paid, rotatedAccepted), "previous identifier still credits after an admin change");
assert.equal(paidPlanForIdentifier("pro", accepted), "pro");
assert.equal(paidPlanForIdentifier(undefined, accepted), null);

// --- config ---
assert.match(kelviqConfigError({}) ?? "", /KELVIQ_SERVER_API_KEY/);
assert.equal(kelviqConfigError(env), null);
assert.equal(kelviqBaseUrl(env), "https://api.kelviq.com", "production env uses the live API");
assert.equal(kelviqBaseUrl({ KELVIQ_ENV: "sandbox" }), "https://sandboxapi.kelviq.com");

// --- settings validation ---
assert.equal(validateKelviqSettings({ standardPlanId: "standard-2026" }).ok, true);
assert.equal(validateKelviqSettings({ standardPlanId: "bad id!" }).ok, false, "spaces and symbols rejected");
assert.equal(validateKelviqSettings({ proPlanId: "a".repeat(65) }).ok, false, "over 64 chars rejected");
assert.equal(validateKelviqSettings({ cardEnabled: "yes" }).ok, false, "non-boolean card flag rejected");
const reset = validateKelviqSettings({ proPlanId: "" });
assert.ok(reset.ok && reset.value.proPlanId === null, "empty string resets to env fallback");
assert.equal(resolveKelviqSettings({ cardEnabled: false }).cardEnabled, false);
assert.equal(resolveKelviqSettings(null).cardEnabled, false, "card stays paused until an admin enables it");
assert.equal(resolveKelviqSettings({ standardPlanId: "<script>" }).standardPlanId, null, "stored junk is ignored");

(async () => {
  // --- customer step ---
  const calls: { method: string; url: string; body?: string }[] = [];
  // statusGet answers the lookup; statusPost answers the create.
  const respond = (statusGet: number, statusPost = 201) =>
    (async (url: string, init: RequestInit) => {
      calls.push({ method: init.method!, url, body: init.body as string | undefined });
      const status = init.method === "POST" ? statusPost : statusGet;
      return new Response(status < 300 ? "{}" : "x", { status });
    }) as typeof fetch;

  await ensureKelviqCustomer({ uid: "uid_abc", email: "a@b.co" }, env, respond(200));
  assert.equal(calls.length, 1, "existing customer: only the lookup");
  assert.equal(calls[0].method, "GET");

  calls.length = 0;
  await ensureKelviqCustomer({ uid: "uid_abc", email: "a@b.co" }, env, respond(404, 201));
  assert.equal(calls.map((c) => c.method).join(","), "GET,POST", "missing customer is created");
  assert.equal(JSON.parse(calls[1].body!).customer_id, "uid_abc");
  assert.equal(calls[1].url, "https://api.kelviq.com/api/v1/customers/");

  // A create that loses a race (409) is treated as success.
  calls.length = 0;
  await ensureKelviqCustomer({ uid: "uid_abc", email: "a@b.co" }, env, respond(404, 409));
  assert.equal(calls.map((c) => c.method).join(","), "GET,POST", "409 on create is not an error");
  await assert.rejects(ensureKelviqCustomer({ uid: "u", email: "e@x.co" }, env, respond(500)), /HTTP 500/, "lookup errors fail closed");

  // --- checkout request shape (no network) ---
  let captured: { url: string; init: RequestInit } | null = null;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    captured = { url, init };
    return new Response(JSON.stringify({ checkoutUrl: "https://checkout.kelviq.com/s/abc" }), { status: 200 });
  }) as typeof fetch;
  const url = await createKelviqCheckout(
    { plan: "pro", planIdentifier: "pro-plan", uid: "uid_abc", email: "a@b.co", siteUrl: "https://audityxe.xyz" },
    env,
    fakeFetch
  );
  assert.equal(url, "https://checkout.kelviq.com/s/abc");
  assert.equal(captured!.url, "https://api.kelviq.com/api/v1/checkout/");
  assert.equal(captured!.init.redirect, "error", "no redirects followed with the key attached");
  const sent = JSON.parse(String(captured!.init.body));
  assert.equal(sent.plan_identifier, "pro-plan");
  assert.equal(sent.charge_period, "ONE_TIME");
  assert.equal(sent.customer_id, "uid_abc");
  assert.equal((captured!.init.headers as Record<string, string>).Authorization, "Bearer kq_test_key");

  const failing = (async () => new Response("nope", { status: 500 })) as typeof fetch;
  await assert.rejects(
    createKelviqCheckout({ plan: "pro", planIdentifier: "pro-plan", uid: "u", email: "e@x.co", siteUrl: "x" }, env, failing)
  );

  // --- shared checkout budget ---
  const now = Date.now();
  assert.equal(kelviqCallTimeoutMs(undefined), 7000, "no deadline: default per-call timeout");
  assert.equal(kelviqCallTimeoutMs(now + 60_000, now), 7000, "plenty of budget: full per-call timeout");
  assert.equal(kelviqCallTimeoutMs(now + 3_000, now), 3000, "per-call timeout shrinks to the remaining budget");
  assert.throws(() => kelviqCallTimeoutMs(now - 1, now), /checkout deadline exceeded/, "spent budget stops the call");

  let touched = false;
  const spent = (async () => {
    touched = true;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  await assert.rejects(
    ensureKelviqCustomer({ uid: "u", email: "e@x.co", deadlineAt: Date.now() - 1 }, env, spent),
    /checkout deadline exceeded/,
    "an exhausted budget never starts a Kelviq call"
  );
  assert.equal(touched, false, "no network call once the budget is spent");

  // A Kelviq timeout is reported as the deadline (a 504 "slow"), not a generic outage.
  const timingOut = (async () => {
    throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  }) as typeof fetch;
  await assert.rejects(
    createKelviqCheckout({ plan: "pro", planIdentifier: "pro-plan", uid: "u", email: "e@x.co", siteUrl: "x" }, env, timingOut),
    /checkout deadline exceeded/,
    "a Kelviq timeout maps to the deadline message"
  );

  console.log("kelviq tests passed");
})();
