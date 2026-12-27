import { createHmac, timingSafeEqual } from "node:crypto";
import type { AutoFixPlan } from "./auto-pr-plan";

// The fix plan travels to the browser and back as a signed token instead of being stored
// anywhere. The server signs the plan it built from an audit, and binds it to the signed-in
// user and to an expiry. Auto-PR only opens a PR from a plan whose signature checks out.
// Nothing is written to Firestore.

export const AUTO_FIX_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const VERSION = 1;
const DOMAIN = "audityxe:auto-fix-plan:v1:";

interface TokenPayload {
  v: number;
  uid: string;
  exp: number;
  plan: AutoFixPlan;
}

function sign(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(DOMAIN + encodedPayload).digest("base64url");
}

export function signAutoFixToken(plan: AutoFixPlan, uid: string, secret: string, now: number = Date.now()): string {
  const payload: TokenPayload = { v: VERSION, uid, exp: now + AUTO_FIX_TOKEN_TTL_MS, plan };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${sign(encoded, secret)}`;
}

/** Returns the plan only when the signature, owner, version, and expiry all check out. Never throws. */
export function verifyAutoFixToken(token: unknown, uid: string, secret: string, now: number = Date.now()): AutoFixPlan | null {
  if (typeof token !== "string" || token.length > 300_000) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const given = token.slice(dot + 1);
  const expected = sign(encoded, secret);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as TokenPayload;
  } catch {
    return null;
  }
  if (payload.v !== VERSION || payload.uid !== uid) return null;
  if (typeof payload.exp !== "number" || payload.exp <= now) return null;
  const plan = payload.plan;
  if (!plan || typeof plan.title !== "string" || typeof plan.body !== "string" || !Array.isArray(plan.files)) return null;
  if (!plan.files.every((f) => f && typeof f.path === "string" && typeof f.content === "string")) return null;
  return plan;
}
