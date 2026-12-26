import { createHash } from "node:crypto";
import { Timestamp, Transaction } from "firebase-admin/firestore";
import { adminDb } from "./firebase/admin";
import {
  CAPTCHA_MAX_ATTEMPTS,
  CAPTCHA_POW_BITS,
  CAPTCHA_TTL_MS,
  answerDigest,
  digestsMatch,
  generateCode,
  newChallengeId,
  newPowNonce,
  normalizeAnswer,
  powValid,
  renderCaptchaSvg,
} from "./captcha";

// Challenge state in Firestore. Only a digest of the answer is stored, keyed by a hash of
// the challenge id. A Firestore TTL policy on `expireAt` (collection captcha_challenges)
// cleans up old records; expired records are rejected in code either way.
const COLLECTION = "captcha_challenges";

export interface IssuedCaptcha {
  id: string;
  svg: string;
  expiresAt: string;
  /** Proof-of-work the client must solve before it submits the answer. */
  pow: { nonce: string; bits: number };
}

export type CaptchaVerdict =
  | { ok: true }
  | { ok: false; reason: "unknown" | "used" | "expired" | "locked" | "wrong"; attemptsLeft?: number };

function docIdFor(challengeId: string): string {
  return createHash("sha256").update(challengeId).digest("hex");
}

function secretOrThrow(): string {
  const s = process.env.CAPTCHA_SECRET;
  if (!s || s.length < 32) throw new CaptchaUnavailableError();
  return s;
}

export class CaptchaUnavailableError extends Error {
  constructor() {
    super("Captcha is not configured.");
  }
}

export async function issueCaptcha(now: number = Date.now()): Promise<IssuedCaptcha> {
  const secret = secretOrThrow();
  const id = newChallengeId();
  const code = generateCode();
  const powNonce = newPowNonce();
  const expiresAt = now + CAPTCHA_TTL_MS;
  await adminDb()
    .collection(COLLECTION)
    .doc(docIdFor(id))
    .set({
      digest: answerDigest(code, id, secret),
      powNonce,
      attempts: 0,
      used: false,
      expiresAt: Timestamp.fromMillis(expiresAt),
      expireAt: Timestamp.fromMillis(expiresAt + 60 * 60 * 1000),
    });
  return {
    id,
    svg: renderCaptchaSvg(code),
    expiresAt: new Date(expiresAt).toISOString(),
    pow: { nonce: powNonce, bits: CAPTCHA_POW_BITS },
  };
}

export interface ChallengeState {
  digest: string;
  attempts: number;
  used: boolean;
  expiresAtMs: number;
}

/**
 * Pure decision for one answer attempt. Returns the verdict and the state to persist.
 * The transaction in verifyCaptcha writes `next` back.
 */
export function decideAttempt(
  state: ChallengeState,
  submittedDigest: string,
  hasAnswer: boolean,
  now: number,
  powOk: boolean = true
): { verdict: CaptchaVerdict; next: ChallengeState } {
  if (state.used) return { verdict: { ok: false, reason: "used" }, next: state };
  if (state.expiresAtMs <= now) return { verdict: { ok: false, reason: "expired" }, next: { ...state, used: true } };
  if (state.attempts >= CAPTCHA_MAX_ATTEMPTS) return { verdict: { ok: false, reason: "locked" }, next: { ...state, used: true } };

  // A missing or wrong proof-of-work counts as a failed attempt, even with the right answer.
  if (powOk && hasAnswer && digestsMatch(submittedDigest, state.digest)) {
    return { verdict: { ok: true }, next: { ...state, used: true, attempts: state.attempts + 1 } };
  }

  const attempts = state.attempts + 1;
  const burned = attempts >= CAPTCHA_MAX_ATTEMPTS;
  const next = { ...state, attempts, used: burned };
  return burned
    ? { verdict: { ok: false, reason: "locked" }, next }
    : { verdict: { ok: false, reason: "wrong", attemptsLeft: CAPTCHA_MAX_ATTEMPTS - attempts }, next };
}

/**
 * Checks an answer. Each challenge is single use. Wrong answers count toward a fixed
 * attempt limit, and the challenge is consumed when that limit is reached. Malformed
 * answers also count as wrong attempts.
 */
export async function verifyCaptcha(
  challengeId: unknown,
  rawAnswer: unknown,
  now: number = Date.now(),
  powSolution: unknown = null
): Promise<CaptchaVerdict> {
  const secret = secretOrThrow();
  if (typeof challengeId !== "string" || challengeId.length < 8 || challengeId.length > 128) {
    return { ok: false, reason: "unknown" };
  }
  const normalized = normalizeAnswer(rawAnswer) ?? "";
  const submittedDigest = answerDigest(normalized, challengeId, secret);
  const ref = adminDb().collection(COLLECTION).doc(docIdFor(challengeId));

  return adminDb().runTransaction(async (tx: Transaction): Promise<CaptchaVerdict> => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, reason: "unknown" };
    const data = snap.data()!;
    const powOk = powValid(data.powNonce, powSolution);
    const state: ChallengeState = {
      digest: String(data.digest ?? ""),
      attempts: typeof data.attempts === "number" ? data.attempts : 0,
      used: data.used === true,
      expiresAtMs: data.expiresAt instanceof Timestamp ? data.expiresAt.toMillis() : 0,
    };
    const { verdict, next } = decideAttempt(state, submittedDigest, normalized.length > 0, now, powOk);
    if (next.used !== state.used || next.attempts !== state.attempts) {
      tx.update(ref, { used: next.used, attempts: next.attempts });
    }
    return verdict;
  });
}
