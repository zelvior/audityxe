// Fixed-window rate limiting for the MCP and OAuth endpoints.
// Subjects are an IP (before auth, so anonymous floods and token guessing are capped)
// and a user id (after auth, so one account can't exhaust capacity).

export interface RateStore {
  /** Increments the counter for `key` in the window that ends at `expiresAt` and returns the new count. */
  increment(key: string, expiresAt: number, now: number): Promise<number>;
}

export interface RateLimit {
  name: string;
  limit: number;
  windowMs: number;
}

export const LIMITS = {
  /** Every MCP request from one IP, including unauthenticated ones. */
  mcpIp: { name: "mcp-ip", limit: 60, windowMs: 60_000 },
  /** MCP requests from one signed-in user (across all their clients). */
  mcpUser: { name: "mcp-user", limit: 120, windowMs: 60_000 },
  /** Token and revoke requests from one IP. Caps brute-force attempts on codes and refresh tokens. */
  oauthTokenIp: { name: "oauth-token-ip", limit: 30, windowMs: 60_000 },
  /** Dynamic client registration from one IP. */
  oauthRegisterIp: { name: "oauth-register-ip", limit: 10, windowMs: 60 * 60_000 },
  /** Consent approvals from one user. */
  oauthApproveUser: { name: "oauth-approve-user", limit: 20, windowMs: 60_000 },
} satisfies Record<string, RateLimit>;

export interface RateResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets. */
  resetSeconds: number;
}

export async function hitRateLimit(
  store: RateStore,
  limit: RateLimit,
  subject: string,
  now: number = Date.now()
): Promise<RateResult> {
  const windowStart = Math.floor(now / limit.windowMs) * limit.windowMs;
  const expiresAt = windowStart + limit.windowMs;
  const count = await store.increment(`${limit.name}:${subject}:${windowStart}`, expiresAt, now);
  const resetSeconds = Math.max(1, Math.ceil((expiresAt - now) / 1000));
  return {
    allowed: count <= limit.limit,
    limit: limit.limit,
    remaining: Math.max(0, limit.limit - count),
    resetSeconds,
  };
}

export function rateLimitHeaders(r: RateResult): Record<string, string> {
  return {
    "RateLimit-Limit": String(r.limit),
    "RateLimit-Remaining": String(r.remaining),
    "RateLimit-Reset": String(r.resetSeconds),
  };
}
