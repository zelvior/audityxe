import { createHash, randomBytes } from "crypto";

/** A PKCE code verifier: 43 to 128 unreserved characters, base64url of 32 random bytes. */
export function createCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

/** S256 code challenge: base64url(SHA-256(verifier)), per RFC 7636. */
export function codeChallengeS256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** An unguessable value for the OAuth `state` parameter (CSRF protection). */
export function createOAuthStateId(): string {
  return randomBytes(24).toString("base64url");
}
