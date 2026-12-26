// Audityxe's own captcha (no third-party service). Pure functions only: code generation,
// answer normalization, keyed digests, and SVG rendering. Challenge state (single use,
// attempt limits, expiry) lives in lib/captcha-store.ts.
//
// The code is 6 characters from an alphabet with look-alikes removed (no 0/O, 1/I/L).
// Only an HMAC of the answer is ever stored, so a leaked challenge record cannot be
// replayed without the server secret.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { CAPTCHA_ALPHABET, CAPTCHA_LENGTH } from "./captcha-alphabet";
export { CAPTCHA_ALPHABET, CAPTCHA_LENGTH };
export const CAPTCHA_MAX_ATTEMPTS = 3;
export const CAPTCHA_TTL_MS = 5 * 60 * 1000;
export const CAPTCHA_MIN_SECRET_LENGTH = 32;
/** Leading zero bits a proof-of-work solution must produce. About 65k hashes on average. */
export const CAPTCHA_POW_BITS = 16;

export type RandomSource = (n: number) => Buffer;

/** Uniform random code via rejection sampling (no modulo bias). */
export function generateCode(rng: RandomSource = randomBytes): string {
  const limit = 256 - (256 % CAPTCHA_ALPHABET.length);
  let out = "";
  while (out.length < CAPTCHA_LENGTH) {
    for (const byte of rng(CAPTCHA_LENGTH * 2)) {
      if (byte >= limit) continue;
      out += CAPTCHA_ALPHABET[byte % CAPTCHA_ALPHABET.length];
      if (out.length === CAPTCHA_LENGTH) break;
    }
  }
  return out;
}

/** Users may type lowercase, spaces, or dashes. Returns null if the shape can't be a code. */
export function normalizeAnswer(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.toUpperCase().replace(/[\s-]/g, "");
  if (cleaned.length !== CAPTCHA_LENGTH) return null;
  for (const ch of cleaned) if (!CAPTCHA_ALPHABET.includes(ch)) return null;
  return cleaned;
}

export function assertCaptchaSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < CAPTCHA_MIN_SECRET_LENGTH) {
    throw new Error(`CAPTCHA_SECRET must be at least ${CAPTCHA_MIN_SECRET_LENGTH} characters.`);
  }
}

/** Digest bound to the challenge id, so a digest can't be reused across challenges. */
export function answerDigest(code: string, challengeId: string, secret: string): string {
  assertCaptchaSecret(secret);
  return createHmac("sha256", secret).update(`captcha:${challengeId}:${code}`).digest("hex");
}

export function digestsMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** Random challenge id, opaque to the client. */
export function newPowNonce(rng: RandomSource = randomBytes): string {
  return rng(16).toString("hex");
}

/** True when sha256(nonce:solution) starts with `bits` zero bits. Pure, never throws. */
export function powValid(nonce: unknown, solution: unknown, bits: number = CAPTCHA_POW_BITS): boolean {
  if (typeof nonce !== "string" || !/^[a-f0-9]{32}$/.test(nonce)) return false;
  if (typeof solution !== "string" || !/^[A-Za-z0-9]{1,24}$/.test(solution)) return false;
  const digest = createHash("sha256").update(`${nonce}:${solution}`).digest();
  let remaining = bits;
  for (const byte of digest) {
    if (remaining <= 0) break;
    if (remaining >= 8) {
      if (byte !== 0) return false;
      remaining -= 8;
    } else {
      return (byte >> (8 - remaining)) === 0;
    }
  }
  return remaining <= 0;
}

export function newChallengeId(rng: RandomSource = randomBytes): string {
  return rng(24).toString("base64url");
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * Renders the code as an SVG: per-glyph rotation and vertical jitter, colored
 * strokes, and crossing noise lines and dots. Deterministic for a given rng.
 */
export function renderCaptchaSvg(code: string, rng: RandomSource = randomBytes): string {
  const w = 220;
  const h = 80;
  const byte = (max: number) => rng(1)[0] % max;
  const palette = ["#1f2937", "#7c3aed", "#0e7490", "#b45309", "#be123c"];

  const glyphs = [...code]
    .map((ch, i) => {
      const x = 22 + i * 32 + byte(6) - 3;
      const y = 52 + byte(14) - 7;
      const rot = byte(50) - 25;
      const color = palette[byte(palette.length)];
      return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" fill="${color}" font-family="monospace" font-size="38" font-weight="700">${esc(ch)}</text>`;
    })
    .join("");

  const lines = Array.from({ length: 6 }, () => {
    const color = palette[byte(palette.length)];
    return `<line x1="${byte(w)}" y1="${byte(h)}" x2="${byte(w)}" y2="${byte(h)}" stroke="${color}" stroke-width="2" opacity="0.6"/>`;
  }).join("");

  const dots = Array.from({ length: 40 }, () => {
    return `<circle cx="${byte(w)}" cy="${byte(h)}" r="1.4" fill="#64748b" opacity="0.7"/>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Captcha challenge"><rect width="100%" height="100%" fill="#f8fafc"/>${lines}${dots}${glyphs}</svg>`;
}
