"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getTrustedRequestHosts = getTrustedRequestHosts;
exports.isTrustedOrigin = isTrustedOrigin;
exports.isTrustedOriginFromHeaders = isTrustedOriginFromHeaders;
exports.looksLikeBot = looksLikeBot;
exports.looksLikeBotUserAgent = looksLikeBotUserAgent;
/**
 * Extracts all hosts that legitimately represent this server's own origin —
 * the direct `Host` header, `X-Forwarded-Host` (for reverse proxies /
 * Vercel / Cloudflare / load balancers that rewrite the upstream Host), and
 * the configured public site URL / Vercel deployment URL when set.
 */
function getTrustedRequestHosts(headers) {
    const hosts = new Set();
    const addHost = (raw) => {
        if (!raw)
            return;
        const first = raw.split(",")[0]?.trim().toLowerCase();
        if (first)
            hosts.add(first);
    };
    addHost(headers.get("host"));
    addHost(headers.get("x-forwarded-host"));
    const configuredSite = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL;
    if (configuredSite) {
        try {
            hosts.add(new URL(configuredSite).host.toLowerCase());
        }
        catch {
            /* ignore malformed env var */
        }
    }
    if (process.env.VERCEL_URL) {
        addHost(process.env.VERCEL_URL);
    }
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
        addHost(process.env.VERCEL_PROJECT_PRODUCTION_URL);
    }
    return Array.from(hosts);
}
/**
 * CSRF defense-in-depth. Auth here is a Bearer token (Firebase ID token),
 * not an ambient cookie, so classic CSRF isn't directly exploitable — but
 * we still verify Origin/Referer on state-changing requests in case a
 * future change adds cookie-based auth, and to reject cross-site fetches
 * outright. Supports reverse proxies / `x-forwarded-host` and configured
 * deployment URLs so legitimate users behind proxies aren't falsely rejected.
 */
function isTrustedOrigin(req) {
    return isTrustedOriginFromHeaders(req.headers);
}
function isTrustedOriginFromHeaders(headers) {
    const trustedHosts = getTrustedRequestHosts(headers);
    if (trustedHosts.length === 0)
        return false;
    const origin = headers.get("origin");
    const referer = headers.get("referer");
    const hostMatches = (candidateUrl) => {
        try {
            const parsed = new URL(candidateUrl);
            const candHost = parsed.host.toLowerCase();
            const candHostname = parsed.hostname.toLowerCase();
            return trustedHosts.some((h) => {
                if (h === candHost)
                    return true;
                // Also match default port normalization (e.g. example.com:443 vs example.com)
                const hNoDefaultPort = h.replace(/:(443|80)$/, "");
                const cNoDefaultPort = candHost.replace(/:(443|80)$/, "");
                if (hNoDefaultPort === cNoDefaultPort)
                    return true;
                // Exact hostname match when proxy strips standard port
                return h === candHostname;
            });
        }
        catch {
            return false;
        }
    };
    if (origin)
        return hostMatches(origin);
    if (referer)
        return hostMatches(referer);
    // No Origin/Referer at all (some non-browser tools) — allow, since the
    // Bearer token is still required and is the real access control here.
    return true;
}
// Explicit automated client signatures (CLI tools, scrapers, headless browsers,
// HTTP libraries). Word-boundary aware so mobile phones like "Cubot" aren't falsely flagged.
const EXPLICIT_BOT_UA_PATTERN = /\b(?:curl|wget|python-requests|python-urllib|aiohttp|httpx|scrapy|headlesschrome|phantomjs|selenium|puppeteer|playwright|httpclient|go-http-client|libwww-perl|okhttp|java)\b|spider|crawler|scraper|slurp|archiver|mediapartners|bingpreview/i;
// Bot/crawler tokens including user-agents ENDING in "bot" (e.g. "Googlebot",
// "AhrefsBot", "bingbot") — excluding real mobile Android browsers whose
// hardware model happens to contain "bot" (e.g. "Cubot").
const BOT_TOKEN_PATTERN = /(?:^|[^a-z0-9])(?:[\w-]*bot|bot)\b|bot$/i;
const REAL_MOBILE_BROWSER_PATTERN = /Mozilla\/5\.0\s*\([^)]*Android[^)]*(?:Mobile|Safari)[^)]*\)\s*AppleWebKit\/[\d.]+\s*\([^)]*\)\s*(?:Chrome|Mobile Safari|Firefox|EdgA)\//i;
/**
 * Heuristic bot detection for abuse-prone endpoints. Not a hard block —
 * used to flag traffic for extra scrutiny (e.g. tighter rate limit)
 * rather than rejecting outright, since legitimate tools sometimes carry
 * generic UAs too.
 */
function looksLikeBot(req) {
    return looksLikeBotUserAgent(req.headers.get("user-agent") || "");
}
function looksLikeBotUserAgent(ua) {
    const trimmed = ua.trim();
    if (!trimmed)
        return true;
    if (EXPLICIT_BOT_UA_PATTERN.test(trimmed))
        return true;
    if (REAL_MOBILE_BROWSER_PATTERN.test(trimmed)) {
        // Still flag genuine mobile bot UAs like "Googlebot" or "HeadlessChrome" handled above;
        // don't false-positive on a Cubot Android phone running real Chrome/Safari.
        return false;
    }
    return BOT_TOKEN_PATTERN.test(trimmed);
}
