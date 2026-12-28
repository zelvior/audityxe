// OpenRouter connection (OAuth PKCE). The user authorizes on openrouter.ai, which returns a code.
// The code is exchanged, with our PKCE verifier, for a key that belongs to the user's account.
// The key is stored with the existing BYOK storage, which encrypts it at rest.
// Docs: https://openrouter.ai/docs/guides/overview/auth/oauth

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_DEFAULT_MODEL = "openrouter/auto";

export function buildOpenRouterAuthUrl(input: { callbackUrl: string; challenge: string; state: string }): string {
  const params = new URLSearchParams({
    callback_url: input.callbackUrl,
    code_challenge: input.challenge,
    code_challenge_method: "S256",
    state: input.state,
    key_label: "Audityxe",
  });
  return `https://openrouter.ai/auth?${params.toString()}`;
}

/** Exchanges the authorization code and verifier for the user's own API key. */
export async function exchangeOpenRouterCode(code: string, verifier: string): Promise<string> {
  const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!res.ok) throw new Error(`OpenRouter rejected the authorization (${res.status}).`);
  const data = (await res.json().catch(() => null)) as { key?: unknown } | null;
  if (!data || typeof data.key !== "string" || data.key.length < 10) throw new Error("OpenRouter returned no key.");
  return data.key;
}
