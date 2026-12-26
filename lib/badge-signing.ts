// Verifiable badges: a score badge that anyone can check. The token is
//   base64url(JSON payload) "." base64url(HMAC-SHA256(payload))
// Only the server holds the secret (BADGE_SIGNING_SECRET), so a copied or edited badge fails
// verification. Badges expire, so an old score cannot be presented as current.

import { createHmac, timingSafeEqual } from "node:crypto";

export const BADGE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export interface BadgePayload {
  host: string;
  score: number;
  issuedAt: number;
}

export type BadgeVerification =
  | { ok: true; payload: BadgePayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" | "invalid-payload" };

function assertSecret(secret: string) {
  if (!secret || secret.length < 32) throw new Error("BADGE_SIGNING_SECRET must be at least 32 characters.");
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function signBadge(payload: BadgePayload, secret: string): string {
  assertSecret(secret);
  if (!HOST_RE.test(payload.host)) throw new Error("Invalid host.");
  if (!Number.isFinite(payload.score) || payload.score < 0 || payload.score > 10) throw new Error("Score must be 0–10.");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

export function verifyBadge(token: string, secret: string, nowMs: number = Date.now(), maxAgeMs = BADGE_MAX_AGE_MS): BadgeVerification {
  assertSecret(secret);
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const [body, mac] = parts;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "bad-signature" };

  let payload: BadgePayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid-payload" };
  }
  if (!payload || typeof payload.host !== "string" || !HOST_RE.test(payload.host) || typeof payload.score !== "number" || typeof payload.issuedAt !== "number") {
    return { ok: false, reason: "invalid-payload" };
  }
  if (nowMs - payload.issuedAt > maxAgeMs) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}
