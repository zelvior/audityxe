/**
 * Minimal request shape these helpers need. Declared here (not imported from
 * next/server) so the standalone CLI package builds without Next.js installed.
 * The web app passes a NextRequest, which satisfies this structurally.
 */
export interface RequestLike {
    headers: {
        get(name: string): string | null;
    };
}
/**
 * Extracts all hosts that legitimately represent this server's own origin —
 * the direct `Host` header, `X-Forwarded-Host` (for reverse proxies /
 * Vercel / Cloudflare / load balancers that rewrite the upstream Host), and
 * the configured public site URL / Vercel deployment URL when set.
 */
export declare function getTrustedRequestHosts(headers: {
    get(name: string): string | null;
}): string[];
/**
 * CSRF defense-in-depth. Auth here is a Bearer token (Firebase ID token),
 * not an ambient cookie, so classic CSRF isn't directly exploitable — but
 * we still verify Origin/Referer on state-changing requests in case a
 * future change adds cookie-based auth, and to reject cross-site fetches
 * outright. Supports reverse proxies / `x-forwarded-host` and configured
 * deployment URLs so legitimate users behind proxies aren't falsely rejected.
 */
export declare function isTrustedOrigin(req: RequestLike): boolean;
export declare function isTrustedOriginFromHeaders(headers: {
    get(name: string): string | null;
}): boolean;
/**
 * Heuristic bot detection for abuse-prone endpoints. Not a hard block —
 * used to flag traffic for extra scrutiny (e.g. tighter rate limit)
 * rather than rejecting outright, since legitimate tools sometimes carry
 * generic UAs too.
 */
export declare function looksLikeBot(req: RequestLike): boolean;
export declare function looksLikeBotUserAgent(ua: string): boolean;
