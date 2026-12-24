"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.COMMON_DKIM_SELECTORS = void 0;
exports.parseSpfTokens = parseSpfTokens;
exports.parseDmarcRecord = parseDmarcRecord;
exports.classifyDkimRecord = classifyDkimRecord;
exports.checkEmailAuthDns = checkEmailAuthDns;
const promises_1 = __importDefault(require("node:dns/promises"));
const html_parse_1 = require("./html-parse");
exports.COMMON_DKIM_SELECTORS = [
    "default", "google", "selector1", "selector2", "k1", "k2", "s1", "s2", "mail",
    "dkim", "s1024", "s2048", "mailgun", "smtp", "mandrill", "sendgrid",
    "20230601", "resend", "protonmail", "protonmail2", "protonmail3",
];
function isDnsConfirmedAbsentError(err) {
    const code = err?.code;
    return code === "ENODATA" || code === "ENOTFOUND";
}
/**
 * Extracts SPF tokens from a single `v=spf1` record and returns the count of
 * DNS-lookup-consuming mechanisms + any `include:`/`redirect=` targets to follow.
 * Per RFC 7208 §4.6.4, `a:1.2.3.4` and `mx:192.0.2.1` (IPv4/IPv6 literal values)
 * consume ZERO DNS lookups.
 */
function parseSpfTokens(spf) {
    const tokens = spf.trim().split(/\s+/).slice(1); // skip "v=spf1"
    let lookupCount = 0;
    const includeTargets = [];
    let redirectTarget = null;
    let qualifier = "none";
    const isIpLiteral = (val) => /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(val) || /^[0-9a-f:]+(?:\/\d+)?$/i.test(val);
    for (const rawToken of tokens) {
        const t = rawToken.toLowerCase();
        const withoutQualifier = t.replace(/^[+\-~?]/, "");
        if (withoutQualifier === "all") {
            if (t.startsWith("-"))
                qualifier = "-all";
            else if (t.startsWith("~"))
                qualifier = "~all";
            else if (t.startsWith("?"))
                qualifier = "?all";
            else
                qualifier = "+all"; // bare "all" or "+all" both mean Pass!
            continue;
        }
        if (/^include:/.test(withoutQualifier)) {
            lookupCount++;
            const target = withoutQualifier.slice("include:".length).trim();
            if (target)
                includeTargets.push(target);
        }
        else if (/^redirect=/.test(withoutQualifier)) {
            lookupCount++;
            const target = withoutQualifier.slice("redirect=".length).trim();
            if (target)
                redirectTarget = target;
        }
        else if (withoutQualifier === "a" || withoutQualifier === "mx" || withoutQualifier === "ptr") {
            lookupCount++;
        }
        else if (/^a:/.test(withoutQualifier) || /^mx:/.test(withoutQualifier)) {
            const arg = withoutQualifier.slice(2);
            // RFC 7208 §4.6.4: a/mx with an IP literal domain-spec costs 0 DNS lookups!
            if (!isIpLiteral(arg))
                lookupCount++;
        }
        else if (/^(?:ptr:|exists:)/.test(withoutQualifier)) {
            lookupCount++;
        }
    }
    return { lookupCount, includeTargets, redirectTarget, qualifier };
}
/**
 * Properly parses a DMARC TXT record per RFC 7489 §6.3 using semicolon-delimited
 * exact tag names — fixes the FN where `rua=mailto:dmarc-p=reject@example.com; p=none`
 * falsely matched `p=reject`!
 */
function parseDmarcRecord(record) {
    let policy = null;
    let pct = null;
    for (const part of record.split(";")) {
        const trimmed = part.trim();
        if (!trimmed)
            continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0)
            continue;
        const key = trimmed.slice(0, eq).trim().toLowerCase();
        const val = trimmed.slice(eq + 1).trim().toLowerCase();
        if (key === "p") {
            // RFC 7489 / DMARCbis may include comments after spaces, take first token
            const firstTok = val.split(/\s+/)[0];
            if (firstTok === "none" || firstTok === "quarantine" || firstTok === "reject") {
                policy = firstTok;
            }
        }
        else if (key === "pct") {
            const parsed = Number(val);
            if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
                pct = parsed;
            }
        }
    }
    return { policy, pct };
}
/**
 * Validates a DKIM TXT record per RFC 6376 §3.6.1:
 * - `v=DKIM1` is optional.
 * - A valid public key has a non-empty `p=` base64 value (e.g. `k=rsa; p=MIIBIjAN...`).
 * - A revoked key has `p=;` or `p=` (empty value).
 */
function classifyDkimRecord(record) {
    let hasDkimVersion = false;
    let hasKeyTag = false;
    let keyValue = "";
    for (const part of record.split(";")) {
        const trimmed = part.trim();
        if (!trimmed)
            continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0)
            continue;
        const key = trimmed.slice(0, eq).trim().toLowerCase();
        const val = trimmed.slice(eq + 1).trim();
        if (key === "v" && val.toLowerCase() === "dkim1")
            hasDkimVersion = true;
        if (key === "p") {
            hasKeyTag = true;
            keyValue = val.replace(/\s+/g, "");
        }
    }
    if (!hasKeyTag)
        return "invalid";
    if (keyValue.length === 0)
        return "revoked";
    // DKIM public keys in base64 are at least ~32 chars (even small 1024-bit RSA / Ed25519 keys)
    if (/^[A-Za-z0-9+/=]+$/.test(keyValue) && (keyValue.length >= 20 || hasDkimVersion)) {
        return "valid";
    }
    return "invalid";
}
/**
 * Recursively counts SPF DNS-lookup mechanisms across nested `include:` and
 * `redirect=` chains per RFC 7208 §4.6.4, with cycle detection and DNS cache.
 */
async function countSpfLookupsRecursive(domain, txtLookup, visited, depth) {
    if (depth > 10 || visited.has(domain.toLowerCase()))
        return 0;
    visited.add(domain.toLowerCase());
    let records;
    try {
        records = await txtLookup(domain);
    }
    catch {
        return 0;
    }
    const spf = records.map((p) => p.join("")).find((r) => /^v=spf1(?:\s|$)/i.test(r.trim()));
    if (!spf)
        return 0;
    const { lookupCount, includeTargets, redirectTarget } = parseSpfTokens(spf);
    let total = lookupCount;
    for (const target of includeTargets) {
        total += await countSpfLookupsRecursive(target, txtLookup, visited, depth + 1);
    }
    if (redirectTarget) {
        total += await countSpfLookupsRecursive(redirectTarget, txtLookup, visited, depth + 1);
    }
    return total;
}
async function checkEmailAuthDns(hostname, timeoutMs = 6000) {
    const cleanHost = hostname.toLowerCase().replace(/\.$/, "");
    const apexDomain = (0, html_parse_1.extractApexDomain)(cleanHost) || cleanHost;
    const isSubdomain = cleanHost !== apexDomain;
    const isPlatformSubdomain = (0, html_parse_1.isPlatformHostedSubdomain)(cleanHost);
    const checkedDomain = apexDomain;
    const empty = {
        fetched: false,
        error: null,
        checkedDomain,
        isSubdomain,
        isPlatformSubdomain,
        txtLookupFailed: false,
        dmarcLookupFailed: false,
        dkimLookupFailed: false,
        hasSpf: false,
        spfRecord: null,
        spfRecordCount: 0,
        spfIsPermissive: false,
        spfQualifier: null,
        spfLookupCount: 0,
        spfExceedsLookupLimit: false,
        hasDmarc: false,
        dmarcRecord: null,
        dmarcRecordCount: 0,
        dmarcPolicy: null,
        dmarcPolicyPct: null,
        dkimSelectorsChecked: exports.COMMON_DKIM_SELECTORS,
        hasDkimOnAnyCommonSelector: false,
        dkimFoundSelector: null,
        hasRevokedDkimRecord: false,
    };
    const withTimeout = (p) => {
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("DNS lookup timed out")), timeoutMs);
        });
        return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
    };
    const txtCache = new Map();
    const cachedResolveTxt = (host) => {
        const key = host.toLowerCase();
        const existing = txtCache.get(key);
        if (existing)
            return existing;
        const p = withTimeout(promises_1.default.resolveTxt(key));
        txtCache.set(key, p);
        return p;
    };
    try {
        // 1. SPF TXT records on organizational apex domain (and subdomain if distinct has its own SPF)
        let txtLookupFailed = false;
        let flatApex = [];
        try {
            const txtRecords = await cachedResolveTxt(checkedDomain);
            flatApex = txtRecords.map((parts) => parts.join(""));
        }
        catch (err) {
            if (!isDnsConfirmedAbsentError(err)) {
                txtLookupFailed = true;
            }
        }
        let spfRecords = flatApex.filter((r) => /^v=spf1(?:\s|$)/i.test(r.trim()));
        let spfLookupDomain = checkedDomain;
        if (isSubdomain && spfRecords.length === 0 && !isPlatformSubdomain) {
            try {
                const subTxt = await cachedResolveTxt(cleanHost);
                const subSpf = subTxt.map((p) => p.join("")).filter((r) => /^v=spf1(?:\s|$)/i.test(r.trim()));
                if (subSpf.length > 0) {
                    spfRecords = subSpf;
                    spfLookupDomain = cleanHost;
                }
            }
            catch {
                /* ignore */
            }
        }
        const spfRecord = spfRecords[0] || null;
        const spfRecordCount = spfRecords.length;
        const parsedSpf = spfRecord ? parseSpfTokens(spfRecord) : null;
        const spfQualifier = parsedSpf?.qualifier ?? null;
        // `?all` (Neutral) and missing `all` and `+all` are permissive/non-protective;
        // `~all` (softfail) is distinguished cleanly so callers can evaluate it alongside DMARC!
        const spfIsPermissive = spfQualifier === "+all" || spfQualifier === "?all" || spfQualifier === "none";
        let spfLookupCount = 0;
        if (spfRecord) {
            const visited = new Set();
            const safeLookup = async (h) => {
                try {
                    return await cachedResolveTxt(h);
                }
                catch {
                    return [];
                }
            };
            spfLookupCount = await countSpfLookupsRecursive(spfLookupDomain, safeLookup, visited, 0);
        }
        const spfExceedsLookupLimit = spfLookupCount > 10;
        // 2. DMARC TXT records (_dmarc.<checkedDomain>, with subdomain fallback to _dmarc.<apexDomain>)
        let dmarcLookupFailed = false;
        let dmarcRecords = [];
        try {
            const dmarcTxt = await cachedResolveTxt(`_dmarc.${checkedDomain}`);
            dmarcRecords = dmarcTxt.map((p) => p.join("")).filter((r) => /^v=dmarc1(?:\s|;|$)/i.test(r.trim()));
        }
        catch (err) {
            if (!isDnsConfirmedAbsentError(err))
                dmarcLookupFailed = true;
        }
        if (isSubdomain && dmarcRecords.length === 0 && !isPlatformSubdomain) {
            try {
                const subDmarcTxt = await cachedResolveTxt(`_dmarc.${cleanHost}`);
                const subDmarc = subDmarcTxt.map((p) => p.join("")).filter((r) => /^v=dmarc1(?:\s|;|$)/i.test(r.trim()));
                if (subDmarc.length > 0)
                    dmarcRecords = subDmarc;
            }
            catch {
                /* ignore */
            }
        }
        const dmarcRecord = dmarcRecords[0] || null;
        const dmarcRecordCount = dmarcRecords.length;
        const parsedDmarc = dmarcRecord ? parseDmarcRecord(dmarcRecord) : { policy: null, pct: null };
        // 3. DKIM TXT records across common selectors (on checkedDomain)
        let dkimAnySucceeded = false;
        let dkimFoundSelector = null;
        let hasRevokedDkimRecord = false;
        await Promise.all(exports.COMMON_DKIM_SELECTORS.map(async (selector) => {
            try {
                const recs = await cachedResolveTxt(`${selector}._domainkey.${checkedDomain}`);
                dkimAnySucceeded = true;
                for (const parts of recs) {
                    const cls = classifyDkimRecord(parts.join(""));
                    if (cls === "valid" && !dkimFoundSelector)
                        dkimFoundSelector = selector;
                    if (cls === "revoked")
                        hasRevokedDkimRecord = true;
                }
            }
            catch (err) {
                if (isDnsConfirmedAbsentError(err)) {
                    dkimAnySucceeded = true;
                }
            }
        }));
        const dkimLookupFailed = !dkimAnySucceeded && !txtLookupFailed;
        return {
            fetched: true,
            error: null,
            checkedDomain,
            isSubdomain,
            isPlatformSubdomain,
            txtLookupFailed,
            dmarcLookupFailed,
            dkimLookupFailed,
            hasSpf: !!spfRecord,
            spfRecord,
            spfRecordCount,
            spfIsPermissive,
            spfQualifier,
            spfLookupCount,
            spfExceedsLookupLimit,
            hasDmarc: !!dmarcRecord,
            dmarcRecord,
            dmarcRecordCount,
            dmarcPolicy: parsedDmarc.policy,
            dmarcPolicyPct: parsedDmarc.pct,
            dkimSelectorsChecked: exports.COMMON_DKIM_SELECTORS,
            hasDkimOnAnyCommonSelector: dkimFoundSelector !== null,
            dkimFoundSelector,
            hasRevokedDkimRecord,
        };
    }
    catch (err) {
        return { ...empty, error: err instanceof Error ? err.message : "DNS lookup failed." };
    }
}
