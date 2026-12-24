export declare class UnsafeUrlError extends Error {
    constructor(message: string);
}
export interface SafeUrlOptions {
    /** Allow localhost / private / internal addresses — intended ONLY for the
     * local-first CLI when the user explicitly audits their own local dev server
     * (e.g. http://localhost:3000 or staging.local). Always false in web API routes. */
    allowLocal?: boolean;
}
/**
 * Expands an IPv6 address into its 8 16-bit numeric groups, handling `::`
 * compression and embedded dotted-quad IPv4 suffixes (e.g. `::ffff:127.0.0.1`).
 * Returns null if malformed.
 */
export declare function expandIpv6Groups(ip: string): number[] | null;
export declare function isPrivateIpv6(ip: string): boolean;
export declare function isPrivateIp(ip: string): boolean;
export declare function isBlockedHostname(hostname: string): boolean;
/**
 * Validates that a URL is safe to fetch server-side: http(s) only, not a
 * blocked hostname, and — if it resolves via DNS — not a private/internal
 * IP. Throws UnsafeUrlError with a user-safe message on failure. Call
 * this before EVERY outbound fetch to a user/site-supplied URL,
 * including every redirect hop, not just the initial request.
 */
export declare function assertSafeUrl(rawUrl: string, options?: SafeUrlOptions): Promise<URL>;
export { UnsafeUrlError as SsrfBlockedError };
/**
 * Synchronous scheme + hostname + literal-IP check (fast path for URL
 * normalization before any network call).
 */
export declare function validateTargetUrl(rawUrl: string, options?: SafeUrlOptions): URL;
export interface SafeFetchInit extends RequestInit, SafeUrlOptions {
    timeoutMs?: number;
    maxRedirects?: number;
}
/**
 * SSRF-safe fetch wrapper: validates the target URL before connecting,
 * enforces a request timeout, and re-validates every redirect hop (including
 * DNS resolution) when following redirects.
 */
export declare function fetchSafe(rawUrl: string, init?: SafeFetchInit): Promise<Response>;
