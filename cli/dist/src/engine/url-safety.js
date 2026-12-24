"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SsrfBlockedError = exports.UnsafeUrlError = void 0;
exports.expandIpv6Groups = expandIpv6Groups;
exports.isPrivateIpv6 = isPrivateIpv6;
exports.isPrivateIp = isPrivateIp;
exports.isBlockedHostname = isBlockedHostname;
exports.assertSafeUrl = assertSafeUrl;
exports.validateTargetUrl = validateTargetUrl;
exports.fetchSafe = fetchSafe;
const dns_1 = require("dns");
const net_1 = require("net");
/**
 * SSRF protection for every outbound fetch Audityxe makes to a
 * user-supplied URL (the target site, redirect hops, robots.txt,
 * sitemap.xml, sampled links/images, og:image). Blocks:
 *   - non-http(s) schemes
 *   - literal loopback/private/link-local/reserved IPs (v4 and v6, incl. hex IPv4-mapped IPv6)
 *   - localhost and other well-known internal hostnames
 *   - cloud metadata endpoints (169.254.169.254, metadata.google.internal, etc.)
 *   - hostnames that resolve to any of the above (DNS-based SSRF)
 *
 * Known limitation: this validates the resolved IP at check time: a
 * malicious DNS server could theoretically change the answer between
 * this check and the actual fetch() call (DNS rebinding). Full
 * protection requires pinning the connection to the validated IP at the
 * socket level, which native fetch doesn't expose. As a mitigation, we
 * re-validate on every redirect hop (not just the first request), which
 * closes the most common real-world exploitation path.
 */
const BLOCKED_HOSTNAMES = new Set([
    "localhost",
    "metadata.google.internal",
    "metadata.goog",
    "instance-data",
]);
const BLOCKED_HOSTNAME_SUFFIXES = [".local", ".localhost", ".internal", ".corp", ".home", ".lan"];
class UnsafeUrlError extends Error {
    constructor(message) {
        super(message);
        this.name = "UnsafeUrlError";
    }
}
exports.UnsafeUrlError = UnsafeUrlError;
exports.SsrfBlockedError = UnsafeUrlError;
function ipv4ToInt(ip) {
    return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}
function isPrivateIpv4(ip) {
    const int = ipv4ToInt(ip);
    const inRange = (base, bits) => {
        const baseInt = ipv4ToInt(base);
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        return (int & mask) === (baseInt & mask);
    };
    return (inRange("0.0.0.0", 8) || // "this" network
        inRange("10.0.0.0", 8) || // RFC1918
        inRange("100.64.0.0", 10) || // CGNAT
        inRange("127.0.0.0", 8) || // loopback
        inRange("169.254.0.0", 16) || // link-local (incl. cloud metadata 169.254.169.254)
        inRange("172.16.0.0", 12) || // RFC1918
        inRange("192.0.0.0", 24) || // IETF protocol assignments
        inRange("192.0.2.0", 24) || // TEST-NET-1
        inRange("192.168.0.0", 16) || // RFC1918
        inRange("198.18.0.0", 15) || // benchmarking
        inRange("198.51.100.0", 24) || // TEST-NET-2
        inRange("203.0.113.0", 24) || // TEST-NET-3
        inRange("224.0.0.0", 4) || // multicast
        inRange("240.0.0.0", 4) // reserved
    );
}
/**
 * Expands an IPv6 address into its 8 16-bit numeric groups, handling `::`
 * compression and embedded dotted-quad IPv4 suffixes (e.g. `::ffff:127.0.0.1`).
 * Returns null if malformed.
 */
function expandIpv6Groups(ip) {
    let normalized = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
    if (!normalized)
        return null;
    // Convert trailing dotted-quad IPv4 (e.g. `::ffff:127.0.0.1`) into two hex groups.
    const lastColon = normalized.lastIndexOf(":");
    if (lastColon >= 0 && normalized.slice(lastColon + 1).includes(".")) {
        const v4 = normalized.slice(lastColon + 1);
        if ((0, net_1.isIP)(v4) !== 4)
            return null;
        const octets = v4.split(".").map(Number);
        const hi = ((octets[0] << 8) | octets[1]).toString(16);
        const lo = ((octets[2] << 8) | octets[3]).toString(16);
        normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
    }
    const halves = normalized.split("::");
    if (halves.length > 2)
        return null;
    const parseSide = (s) => {
        if (!s)
            return [];
        const parts = s.split(":");
        const nums = [];
        for (const p of parts) {
            if (!/^[0-9a-f]{1,4}$/.test(p))
                return null;
            nums.push(parseInt(p, 16));
        }
        return nums;
    };
    if (halves.length === 1) {
        const nums = parseSide(halves[0]);
        return nums && nums.length === 8 ? nums : null;
    }
    const left = parseSide(halves[0]);
    const right = parseSide(halves[1]);
    if (!left || !right)
        return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 0)
        return null;
    return [...left, ...Array(missing).fill(0), ...right];
}
function isPrivateIpv6(ip) {
    const groups = expandIpv6Groups(ip);
    if (!groups)
        return true; // malformed — fail closed
    const isZeroPrefix = (count) => groups.slice(0, count).every((g) => g === 0);
    // ::1 (loopback) and :: (unspecified)
    if (isZeroPrefix(7) && (groups[7] === 1 || groups[7] === 0))
        return true;
    // IPv4-mapped (::ffff:0:0/96) and IPv4-translated (::ffff:0:0:0/96) —
    // handles BOTH dotted-quad (::ffff:127.0.0.1) AND hex (::ffff:7f00:1, ::ffff:a9fe:a9fe)!
    if (isZeroPrefix(5) && groups[5] === 0xffff) {
        const a = (groups[6] >> 8) & 0xff;
        const b = groups[6] & 0xff;
        const c = (groups[7] >> 8) & 0xff;
        const d = groups[7] & 0xff;
        return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
    }
    if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0xffff && groups[5] === 0) {
        const a = (groups[6] >> 8) & 0xff;
        const b = groups[6] & 0xff;
        const c = (groups[7] >> 8) & 0xff;
        const d = groups[7] & 0xff;
        return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
    }
    // Deprecated IPv4-compatible (::a.b.c.d / ::7f00:1) when not :: or ::1
    if (isZeroPrefix(6)) {
        const a = (groups[6] >> 8) & 0xff;
        const b = groups[6] & 0xff;
        const c = (groups[7] >> 8) & 0xff;
        const d = groups[7] & 0xff;
        return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
    }
    const first = groups[0];
    if ((first & 0xffc0) === 0xfe80)
        return true; // link-local fe80::/10
    if ((first & 0xffc0) === 0xfec0)
        return true; // deprecated site-local fec0::/10
    if ((first & 0xfe00) === 0xfc00)
        return true; // unique local fc00::/7
    if ((first & 0xff00) === 0xff00)
        return true; // multicast ff00::/8
    if (first === 0x2001 && groups[1] === 0x0db8)
        return true; // documentation 2001:db8::/32
    if (first === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0)
        return true; // discard-only 100::/64
    return false;
}
function isPrivateIp(ip) {
    const version = (0, net_1.isIP)(ip);
    if (version === 4)
        return isPrivateIpv4(ip);
    if (version === 6)
        return isPrivateIpv6(ip);
    return true; // not a recognizable IP at all — fail closed
}
function isBlockedHostname(hostname) {
    const h = hostname.toLowerCase().replace(/\.$/, "");
    if (BLOCKED_HOSTNAMES.has(h))
        return true;
    return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => h.endsWith(suffix));
}
/**
 * Validates that a URL is safe to fetch server-side: http(s) only, not a
 * blocked hostname, and — if it resolves via DNS — not a private/internal
 * IP. Throws UnsafeUrlError with a user-safe message on failure. Call
 * this before EVERY outbound fetch to a user/site-supplied URL,
 * including every redirect hop, not just the initial request.
 */
async function assertSafeUrl(rawUrl, options) {
    let url;
    try {
        url = new URL(rawUrl);
    }
    catch {
        throw new UnsafeUrlError("That doesn't look like a valid URL.");
    }
    if (!/^https?:$/.test(url.protocol)) {
        throw new UnsafeUrlError("Only http:// and https:// URLs can be audited.");
    }
    const hostname = url.hostname;
    if (!hostname) {
        throw new UnsafeUrlError("That URL has no valid hostname.");
    }
    if (options?.allowLocal) {
        return url;
    }
    if (isBlockedHostname(hostname)) {
        throw new UnsafeUrlError("This host can't be audited.");
    }
    // If the hostname is itself a literal IP, check it directly. IPv6
    // literals in a URL are bracketed (e.g. "[::1]") — net.isIP() doesn't
    // recognize the brackets, so strip them first or this would silently
    // fall through to DNS resolution instead of being caught here.
    const unbracketed = hostname.replace(/^\[|\]$/g, "");
    if ((0, net_1.isIP)(unbracketed)) {
        if (isPrivateIp(unbracketed)) {
            throw new UnsafeUrlError("This host can't be audited.");
        }
        return url;
    }
    // Otherwise resolve it and make sure every answer is a public address.
    let addresses;
    try {
        const results = await dns_1.promises.lookup(hostname, { all: true, verbatim: true });
        addresses = results.map((r) => r.address);
    }
    catch {
        throw new UnsafeUrlError("This domain doesn't resolve to anything.");
    }
    if (addresses.length === 0) {
        throw new UnsafeUrlError("This domain doesn't resolve to anything.");
    }
    if (addresses.some((addr) => isPrivateIp(addr))) {
        throw new UnsafeUrlError("This host resolves to a private or internal address and can't be audited.");
    }
    return url;
}
/**
 * Synchronous scheme + hostname + literal-IP check (fast path for URL
 * normalization before any network call).
 */
function validateTargetUrl(rawUrl, options = {}) {
    let url;
    try {
        url = new URL(rawUrl);
    }
    catch {
        throw new UnsafeUrlError("That doesn't look like a valid URL.");
    }
    if (!/^https?:$/.test(url.protocol)) {
        throw new UnsafeUrlError("Only http:// and https:// URLs can be audited.");
    }
    if (options.allowLocal) {
        return url;
    }
    const hostname = url.hostname;
    if (!hostname) {
        throw new UnsafeUrlError("That URL has no valid hostname.");
    }
    if (isBlockedHostname(hostname)) {
        throw new UnsafeUrlError("This host can't be audited.");
    }
    const unbracketed = hostname.replace(/^\[|\]$/g, "");
    if ((0, net_1.isIP)(unbracketed) && isPrivateIp(unbracketed)) {
        throw new UnsafeUrlError("This host resolves to a private or internal address and can't be audited.");
    }
    return url;
}
/**
 * SSRF-safe fetch wrapper: validates the target URL before connecting,
 * enforces a request timeout, and re-validates every redirect hop (including
 * DNS resolution) when following redirects.
 */
async function fetchSafe(rawUrl, init = {}) {
    const { allowLocal = false, timeoutMs = 10000, maxRedirects = 5, redirect, headers, ...rest } = init;
    let currentUrl = (await assertSafeUrl(rawUrl, { allowLocal })).toString();
    // Manual redirect mode: caller validates each Location hop themselves.
    if (redirect === "manual") {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        if (rest.signal) {
            if (rest.signal.aborted)
                controller.abort();
            else
                rest.signal.addEventListener("abort", () => controller.abort(), { once: true });
        }
        try {
            return await fetch(currentUrl, { ...rest, headers, redirect: "manual", signal: controller.signal });
        }
        finally {
            clearTimeout(timer);
        }
    }
    for (let hop = 0; hop <= maxRedirects; hop++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        if (rest.signal) {
            if (rest.signal.aborted)
                controller.abort();
            else
                rest.signal.addEventListener("abort", () => controller.abort(), { once: true });
        }
        let res;
        try {
            res = await fetch(currentUrl, { ...rest, headers, redirect: "manual", signal: controller.signal });
        }
        finally {
            clearTimeout(timer);
        }
        if (redirect === "error" && res.status >= 300 && res.status < 400) {
            await res.body?.cancel().catch(() => { });
            throw new Error("Unexpected redirect.");
        }
        const loc = res.headers.get("location");
        if (res.status >= 300 && res.status < 400 && loc) {
            await res.body?.cancel().catch(() => { });
            const nextAbs = new URL(loc, currentUrl).toString();
            currentUrl = (await assertSafeUrl(nextAbs, { allowLocal })).toString();
            continue;
        }
        return res;
    }
    throw new Error("Too many redirects.");
}
