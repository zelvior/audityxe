"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.analyzeRedirectsAndCookies = exports.analyzeHtmlStructureAndContent = exports.analyzeSecurityHeaders = exports.analyzeSiteContext = void 0;
exports.statusFromFindings = statusFromFindings;
exports.buildTlsModule = buildTlsModule;
exports.buildDnsSecurityModule = buildDnsSecurityModule;
exports.buildEmailAuthModule = buildEmailAuthModule;
exports.buildSecurityModule = buildSecurityModule;
exports.buildSiteContextModule = buildSiteContextModule;
exports.evaluateAiCrawlersInRobotsTxt = evaluateAiCrawlersInRobotsTxt;
exports.buildDeepSignalModules = buildDeepSignalModules;
exports.buildPageSpeedModule = buildPageSpeedModule;
exports.buildCruxModule = buildCruxModule;
exports.buildTechnicalAndSeoModules = buildTechnicalAndSeoModules;
const analyze_1 = require("./analyze");
Object.defineProperty(exports, "analyzeHtmlStructureAndContent", { enumerable: true, get: function () { return analyze_1.analyzeHtmlStructureAndContent; } });
Object.defineProperty(exports, "analyzeRedirectsAndCookies", { enumerable: true, get: function () { return analyze_1.analyzeRedirectsAndCookies; } });
Object.defineProperty(exports, "analyzeSecurityHeaders", { enumerable: true, get: function () { return analyze_1.analyzeSecurityHeaders; } });
const network_checks_1 = require("./network-checks");
const legal_pages_1 = require("./legal-pages");
Object.defineProperty(exports, "analyzeSiteContext", { enumerable: true, get: function () { return legal_pages_1.analyzeSiteContext; } });
const site_context_1 = require("./site-context");
const tls_check_1 = require("./tls-check");
const dns_security_1 = require("./dns-security");
const dns_email_auth_1 = require("./dns-email-auth");
const deep_signals_1 = require("./deep-signals");
const html_parse_1 = require("./html-parse");
const url_safety_1 = require("./url-safety");
const site_crawl_1 = require("./site-crawl");
const site_crawl_deep_1 = require("./site-crawl-deep");
const site_crawl_max_1 = require("./site-crawl-max");
const audit_modes_1 = require("./audit-modes");
// =============================================================================
// Deterministic Weighted Scoring Engine (Fixes 14/16+high+low->2.9 & 19/20+low->6.9!)
// =============================================================================
const SEVERITY_PENALTY = {
    critical: { fail: 4.0, warn: 1.5 },
    high: { fail: 2.5, warn: 1.0 },
    medium: { fail: 1.5, warn: 0.6 },
    low: { fail: 0.7, warn: 0.25 },
};
function statusFromFindings(findings) {
    const confirmed = findings.filter((f) => !f.unverifiable);
    if (confirmed.length === 0) {
        // All checks were unverifiable (e.g. DNS timeout / blocked) — align web & CLI cleanly!
        return { status: "good", score: null };
    }
    let score = 10;
    let failCount = 0;
    let criticalFails = 0;
    let highFails = 0;
    let nonLowWarns = 0;
    for (const f of confirmed) {
        if (f.status === "fail") {
            failCount++;
            const sev = f.severity ?? "high";
            if (sev === "critical")
                criticalFails++;
            if (sev === "high")
                highFails++;
            score -= SEVERITY_PENALTY[sev].fail;
        }
        else if (f.status === "warn" || f.status === "warning") {
            const sev = f.severity ?? "medium";
            if (sev !== "low")
                nonLowWarns++;
            score -= SEVERITY_PENALTY[sev].warn;
        }
    }
    score = Math.max(0, Math.min(10, Math.round(score * 10) / 10));
    let status = "good";
    if (criticalFails >= 1 ||
        (failCount >= 2 && score < 4.5) ||
        (failCount >= 3 && score < 6.0) ||
        (highFails >= 3 && score < 5.5)) {
        status = "critical";
    }
    else if (failCount >= 1 || nonLowWarns >= 1 || score < 8.5) {
        status = "warning";
    }
    else {
        status = "good";
    }
    return { status, score };
}
function buildModule(id, label, summary, findings) {
    const { status, score } = statusFromFindings(findings);
    return { id, label, status, score, summary, findings };
}
function normalizeFindingStatus(s) {
    if (s === "pass")
        return "pass";
    if (s === "fail")
        return "fail";
    return "warn";
}
// =============================================================================
// 1. TLS / SSL Module (consumes fixed tls-check.ts + legacy TLS 1.0/1.1 probe)
// =============================================================================
async function buildTlsModule(targetUrl, hostname) {
    const isHttps = targetUrl.startsWith("https://");
    if (!isHttps) {
        const emptyTls = {
            fetched: false,
            error: "HTTP URL (no TLS)",
            protocol: null,
            cipherName: null,
            subjectCN: null,
            issuerCN: null,
            issuerOrg: null,
            validFrom: null,
            validTo: null,
            daysUntilExpiry: null,
            isExpired: false,
            isNotYetValid: false,
            isSelfSigned: false,
            hostnameMatches: false,
            sanCount: 0,
            altNames: [],
            isWeakProtocol: false,
            isWeakCipher: false,
            isAuthorized: false,
            authorizationError: null,
            acceptsLegacyTls: null,
            keyBits: null,
            keyType: null,
        };
        const findings = [
            {
                label: "HTTPS not enabled",
                status: "fail",
                severity: "critical",
                detail: "The target URL uses plain HTTP instead of HTTPS.",
                evidence: targetUrl,
                confidence: "high",
            },
        ];
        return {
            module: buildModule("tls", "TLS / SSL Certificate", "Site is served over unencrypted HTTP.", findings),
            tls: emptyTls,
        };
    }
    const tls = await (0, tls_check_1.checkTlsCertificate)(hostname);
    const legacyProbe = tls.fetched
        ? { checked: true, acceptsLegacyTls: tls.acceptsLegacyTls }
        : { checked: false, acceptsLegacyTls: null };
    const findings = [];
    if (!tls.fetched) {
        const isTimeout = /timed out/i.test(tls.error || "");
        findings.push({
            label: isTimeout ? "TLS handshake timed out" : "TLS handshake failed",
            status: "fail",
            severity: isTimeout ? "medium" : "critical",
            detail: `Could not establish a TLS connection to ${hostname}:443 — ${tls.error || "unknown error"}`,
            evidence: tls.error,
            confidence: isTimeout ? "low" : "high",
            unverifiable: isTimeout,
        });
        return {
            module: buildModule("tls", "TLS / SSL Certificate", isTimeout ? "TLS handshake timed out and could not be verified." : "TLS connection failed.", findings),
            tls,
        };
    }
    if (tls.isSelfSigned) {
        findings.push({
            label: "Self-signed TLS certificate",
            status: "fail",
            severity: "critical",
            detail: "The presented certificate is self-signed and will trigger browser security warnings.",
            evidence: tls.authorizationError || tls.issuerCN || "self-signed",
            confidence: "high",
        });
    }
    else if (!tls.isAuthorized && tls.authorizationError && tls.hostnameMatches && !tls.isExpired && !tls.isNotYetValid) {
        findings.push({
            label: "Certificate chain not trusted by local trust store",
            status: "fail",
            severity: "high",
            detail: `TLS certificate chain validation reported: ${tls.authorizationError}.`,
            evidence: tls.authorizationError,
            confidence: "medium",
        });
    }
    else {
        findings.push({
            label: "Certificate issued by trusted CA",
            status: "pass",
            detail: `Issued by ${tls.issuerOrg || tls.issuerCN || "trusted CA"}.`,
            evidence: tls.issuerOrg || tls.issuerCN,
            confidence: "high",
        });
    }
    if (tls.isNotYetValid) {
        findings.push({
            label: "TLS certificate is not yet valid",
            status: "fail",
            severity: "critical",
            detail: `Certificate validity starts on ${tls.validFrom || "a future date"}.`,
            evidence: tls.validFrom,
            confidence: "high",
        });
    }
    else if (tls.isExpired) {
        findings.push({
            label: "TLS certificate expired",
            status: "fail",
            severity: "critical",
            detail: `Certificate expired on ${tls.validTo || "an earlier date"}.`,
            evidence: tls.validTo,
            confidence: "high",
        });
    }
    else if (tls.daysUntilExpiry !== null && tls.daysUntilExpiry < 14) {
        findings.push({
            label: `TLS certificate expires in ${tls.daysUntilExpiry} days`,
            status: "warn",
            severity: "high",
            detail: `Certificate expires soon (${tls.validTo ? tls.validTo.slice(0, 10) : "imminent"}). Renew immediately to avoid outage.`,
            evidence: `${tls.daysUntilExpiry} days remaining`,
            confidence: "high",
        });
    }
    else if (tls.daysUntilExpiry !== null) {
        findings.push({
            label: `Certificate valid (${tls.daysUntilExpiry} days remaining)`,
            status: "pass",
            detail: `Valid until ${tls.validTo ? tls.validTo.slice(0, 10) : "future date"}.`,
            evidence: `${tls.daysUntilExpiry} days`,
            confidence: "high",
        });
    }
    if (!tls.hostnameMatches) {
        findings.push({
            label: "TLS hostname mismatch",
            status: "fail",
            severity: "critical",
            detail: `Certificate SANs do not cover ${hostname}.`,
            evidence: tls.altNames.slice(0, 5).join(", ") || tls.subjectCN,
            confidence: "high",
        });
    }
    else {
        findings.push({
            label: "Hostname matches certificate SAN",
            status: "pass",
            detail: `Certificate SAN list covers ${hostname}.`,
            evidence: tls.altNames.slice(0, 5).join(", ") || hostname,
            confidence: "high",
        });
    }
    if (tls.protocol) {
        if (!tls.isWeakProtocol) {
            findings.push({
                label: `Modern protocol (${tls.protocol})`,
                status: "pass",
                detail: `Negotiated ${tls.protocol}${tls.cipherName ? ` with ${tls.cipherName}` : ""}.`,
                evidence: `${tls.protocol} / ${tls.cipherName || "n/a"}`,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `Outdated TLS protocol (${tls.protocol})`,
                status: "fail",
                severity: "critical",
                detail: `Server negotiated deprecated ${tls.protocol}. Upgrade to TLS 1.2 or TLS 1.3.`,
                evidence: tls.protocol,
                confidence: "high",
            });
        }
    }
    if (legacyProbe.checked && legacyProbe.acceptsLegacyTls === true) {
        findings.push({
            label: "Legacy TLS 1.0/1.1 accepted",
            status: "fail",
            severity: "high",
            detail: "Server accepted a deprecated TLS 1.0 or TLS 1.1 handshake. Disable TLS 1.0 and TLS 1.1 per RFC 8996.",
            evidence: "Legacy TLS handshake succeeded",
            confidence: "high",
        });
    }
    else if (legacyProbe.checked && legacyProbe.acceptsLegacyTls === false) {
        findings.push({
            label: "Legacy TLS 1.0/1.1 disabled",
            status: "pass",
            detail: "Server rejects deprecated TLS 1.0 and TLS 1.1 handshakes.",
            evidence: "TLSv1.0 & TLSv1.1 rejected",
            confidence: "high",
        });
    }
    if (tls.keyType || tls.keyBits) {
        const strongKey = (0, tls_check_1.isStrongPublicKey)(tls.keyType, tls.keyBits);
        const keyLabel = `${tls.keyType || "key"}${tls.keyBits ? ` ${tls.keyBits}-bit` : ""}`;
        if (strongKey === false) {
            findings.push({
                label: `Weak TLS public key (${keyLabel})`,
                status: "fail",
                severity: "high",
                detail: `Certificate uses a weak public key (${keyLabel}). Use ECDSA P-256/P-384, Ed25519, or RSA >= 2048-bit.`,
                evidence: keyLabel,
                confidence: "high",
            });
        }
        else if (strongKey === true) {
            findings.push({
                label: `Strong public key (${keyLabel})`,
                status: "pass",
                detail: `Certificate uses a strong ${keyLabel} public key.`,
                evidence: keyLabel,
                confidence: "high",
            });
        }
    }
    if (tls.isWeakCipher) {
        findings.push({
            label: "Weak cipher suite negotiated",
            status: "fail",
            severity: "high",
            detail: `Negotiated cipher suite ${tls.cipherName} uses weak encryption or authentication.`,
            evidence: tls.cipherName,
            confidence: "high",
        });
    }
    return {
        module: buildModule("tls", "TLS / SSL Certificate", "Certificate validity, protocol strength, cipher suite, and SAN verification.", findings),
        tls,
    };
}
// =============================================================================
// 2. DNS Security Module (consumes fixed dns-security.ts)
// =============================================================================
async function buildDnsSecurityModule(hostname) {
    const dnsSec = await (0, dns_security_1.checkDnsSecurity)(hostname);
    const findings = [];
    if (!dnsSec.fetched) {
        findings.push({
            label: "DNS records could not be verified",
            status: "warn",
            severity: "medium",
            detail: dnsSec.error || "DNS lookup timed out or failed.",
            evidence: dnsSec.error,
            confidence: null,
            unverifiable: true,
        });
        return {
            module: buildModule("dns-security", "DNS Security", "DNS security checks could not be verified due to resolver error.", findings),
            dnsSec,
        };
    }
    if (dnsSec.isPlatformSubdomain) {
        findings.push({
            label: `Platform-hosted subdomain (${hostname.toLowerCase().replace(/\.$/, "")})`,
            status: "pass",
            detail: `Hosted on a managed platform domain (${dnsSec.zoneDomain}) — zone-level CAA/DNSSEC/NS policies are managed by the hosting provider.`,
            evidence: `${hostname} (zone: ${dnsSec.zoneDomain})`,
            confidence: "high",
        });
    }
    // Nameservers (verify lookup failure vs genuine single NS)
    if (dnsSec.nsLookupFailed) {
        if (!dnsSec.isPlatformSubdomain) {
            findings.push({
                label: "Nameserver lookup unverifiable",
                status: "warn",
                severity: "low",
                detail: `Could not verify NS records for ${dnsSec.zoneDomain} due to a DNS resolver error or timeout.`,
                evidence: `NS ${dnsSec.zoneDomain} lookup failed`,
                confidence: null,
                unverifiable: true,
            });
        }
    }
    else if (dnsSec.nsRecords.length > 0) {
        if (dnsSec.nsRecords.length < 2 && !dnsSec.isPlatformSubdomain) {
            findings.push({
                label: "Single authoritative nameserver",
                status: "warn",
                severity: "medium",
                detail: `Only ${dnsSec.nsRecords.length} nameserver found (${dnsSec.nsRecords.join(", ")}). RFC 1034 recommends at least 2 NS records for resilience.`,
                evidence: dnsSec.nsRecords.join(", "),
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `Redundant nameservers (${dnsSec.nsRecords.length})`,
                status: "pass",
                detail: `Found ${dnsSec.nsRecords.length} authoritative nameservers for ${dnsSec.zoneDomain}.`,
                evidence: dnsSec.nsRecords.slice(0, 4).join(", "),
                confidence: "high",
            });
        }
    }
    // DNSSEC (explicitly distinguish DNSSEC AD bit vs DS, and never false-fail on DoH timeout!)
    if (dnsSec.dnssecEnabled === true) {
        findings.push({
            label: "DNSSEC enabled",
            status: "pass",
            detail: `DNSSEC validation is active (AD verified) for ${dnsSec.zoneDomain}.`,
            evidence: `DNSSEC AD=true for ${dnsSec.zoneDomain}`,
            confidence: "high",
        });
    }
    else if (dnsSec.dnssecEnabled === false) {
        if (dnsSec.isPlatformSubdomain) {
            findings.push({
                label: "DNSSEC managed by hosting platform",
                status: "pass",
                detail: `DNSSEC is controlled by ${dnsSec.zoneDomain}.`,
                evidence: dnsSec.zoneDomain,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: "DNSSEC not enabled",
                status: "warn",
                severity: "low",
                detail: `Zone ${dnsSec.zoneDomain} responded without DNSSEC validation (AD=false). Enabling DNSSEC protects against DNS spoofing/cache poisoning.`,
                evidence: `DNSSEC AD=false for ${dnsSec.zoneDomain}`,
                confidence: "high",
            });
        }
    }
    else if (!dnsSec.isPlatformSubdomain) {
        findings.push({
            label: "DNSSEC status unverifiable",
            status: "warn",
            severity: "low",
            detail: `DNSSEC lookup for ${dnsSec.zoneDomain} timed out or failed.`,
            evidence: "DoH lookup failed/timed out",
            confidence: null,
            unverifiable: true,
        });
    }
    // CAA (issue/issuewild vs iodef-only vs lookup failed!)
    if (dnsSec.caaLookupFailed) {
        if (!dnsSec.isPlatformSubdomain) {
            findings.push({
                label: "CAA lookup unverifiable",
                status: "warn",
                severity: "low",
                detail: `CAA lookup for ${dnsSec.zoneDomain} timed out or failed.`,
                evidence: "CAA lookup failed",
                confidence: null,
                unverifiable: true,
            });
        }
    }
    else if (dnsSec.hasCaaIssuanceRestriction) {
        findings.push({
            label: "CAA issuance policy configured",
            status: "pass",
            detail: `CAA records restrict certificate issuance for ${dnsSec.zoneDomain} (${dnsSec.caaIssuers.join(", ")}).`,
            evidence: dnsSec.caaIssuers.slice(0, 4).join(", "),
            confidence: "high",
        });
    }
    else if (dnsSec.hasCaaRecords) {
        findings.push({
            label: "CAA present without issuance restriction (iodef-only)",
            status: "warn",
            severity: "low",
            detail: `CAA record(s) were found for ${dnsSec.zoneDomain}, but without an issue or issuewild tag restricting certificate authorities.`,
            evidence: `CAA count: ${dnsSec.caaIssuers.length}`,
            confidence: "high",
        });
    }
    else if (!dnsSec.isPlatformSubdomain) {
        findings.push({
            label: "No CAA records",
            status: "warn",
            severity: "low",
            detail: `No CAA records published for ${dnsSec.zoneDomain}. Publishing CAA restricts which CAs may issue certificates for your domain.`,
            evidence: `ENODATA for CAA ${dnsSec.zoneDomain}`,
            confidence: "high",
        });
    }
    // Dangling CNAME / Subdomain Takeover (only on confirmed NXDOMAIN or confirmed HTTP unclaimed fingerprint!)
    if (dnsSec.possibleDanglingCname) {
        findings.push({
            label: dnsSec.danglingReason === "http_unclaimed"
                ? "Unclaimed external host (takeover risk)"
                : "Dangling CNAME / subdomain takeover risk",
            status: "fail",
            severity: "critical",
            detail: dnsSec.danglingReason === "http_unclaimed"
                ? `${hostname} points to ${dnsSec.cnameChain.join(" -> ")} (${dnsSec.cnamePointsToKnownService}), which returned an unclaimed-service fingerprint and may be vulnerable to subdomain takeover.`
                : `${hostname} points via CNAME to ${dnsSec.cnameChain.join(" -> ")} (${dnsSec.cnamePointsToKnownService}), which returned NXDOMAIN — vulnerable to subdomain takeover.`,
            evidence: dnsSec.cnameChain.join(" -> "),
            confidence: "high",
        });
    }
    else if (dnsSec.cnameTargetLookupFailed) {
        findings.push({
            label: "CNAME target resolution unverifiable",
            status: "warn",
            severity: "low",
            detail: `CNAME target (${dnsSec.cnameChain.join(" -> ")}) lookup timed out or errored; takeover status could not be verified.`,
            evidence: dnsSec.cnameChain.join(" -> "),
            confidence: null,
            unverifiable: true,
        });
    }
    else if (dnsSec.cnameChain.length > 0) {
        findings.push({
            label: "CNAME chain healthy",
            status: "pass",
            detail: `CNAME chain (${dnsSec.cnameChain.join(" -> ")}) resolves cleanly without takeover fingerprints.`,
            evidence: dnsSec.cnameChain.join(" -> "),
            confidence: "high",
        });
    }
    return {
        module: buildModule("dns-security", "DNS Security", "Authoritative nameservers, DNSSEC, CAA issuance restrictions, and subdomain takeover checks.", findings),
        dnsSec,
    };
}
// =============================================================================
// 3. Email Auth (SPF / DMARC / DKIM) Module (consumes fixed dns-email-auth.ts)
// =============================================================================
async function buildEmailAuthModule(hostname) {
    const emailAuth = await (0, dns_email_auth_1.checkEmailAuthDns)(hostname);
    const findings = [];
    if (!emailAuth.fetched) {
        findings.push({
            label: "Email authentication DNS check failed",
            status: "warn",
            severity: "medium",
            detail: emailAuth.error || "DNS lookup failed.",
            evidence: emailAuth.error,
            confidence: null,
            unverifiable: true,
        });
        return {
            module: buildModule("email-auth", "Email Authentication (SPF/DMARC/DKIM)", "DNS lookup failed; email authentication could not be verified.", findings),
            emailAuth,
        };
    }
    if (emailAuth.isPlatformSubdomain) {
        findings.push({
            label: `Managed hosting subdomain (${emailAuth.checkedDomain})`,
            status: "pass",
            detail: `${hostname} is hosted under ${emailAuth.checkedDomain}; organizational SPF/DMARC/DKIM policies belong to the custom domain.`,
            evidence: hostname,
            confidence: "high",
        });
        return {
            module: buildModule("email-auth", "Email Authentication (SPF/DMARC/DKIM)", "Platform-hosted subdomain — custom email authentication applies to your own domain.", findings),
            emailAuth,
        };
    }
    const enforcedDmarc = emailAuth.hasDmarc &&
        emailAuth.dmarcRecordCount === 1 &&
        (emailAuth.dmarcPolicy === "reject" || emailAuth.dmarcPolicy === "quarantine") &&
        emailAuth.dmarcPolicyPct !== 0;
    // --- Null MX (RFC 7505) ---
    if (emailAuth.hasNullMx) {
        findings.push({
            label: "Null MX declared (0 .)",
            status: "pass",
            detail: `${emailAuth.checkedDomain} publishes a Null MX record (priority 0, exchange "."), explicitly stating it does not accept email (RFC 7505).`,
            evidence: "MX 0 .",
            confidence: "high",
        });
    }
    // --- SPF ---
    if (emailAuth.txtLookupFailed) {
        findings.push({
            label: "SPF lookup unverifiable (DNS timeout)",
            status: "warn",
            severity: "medium",
            detail: `TXT lookup for ${emailAuth.checkedDomain} timed out; SPF presence could not be confirmed.`,
            evidence: `TXT ${emailAuth.checkedDomain} timed out`,
            confidence: null,
            unverifiable: true,
        });
    }
    else if (!emailAuth.hasSpf) {
        findings.push({
            label: "Missing SPF record",
            status: "warn",
            severity: "medium",
            detail: `No v=spf1 TXT record was found on ${emailAuth.checkedDomain}. Receiving mail servers cannot verify authorized senders.`,
            evidence: `ENODATA: no v=spf1 on ${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    else if (emailAuth.spfRecordCount > 1) {
        findings.push({
            label: `Multiple SPF records (${emailAuth.spfRecordCount}) — RFC 7208 PermError`,
            status: "fail",
            severity: "high",
            detail: `Found ${emailAuth.spfRecordCount} separate v=spf1 TXT records on ${emailAuth.checkedDomain}. RFC 7208 §3.2 allows only one SPF record; multiple records cause SPF PermError.`,
            evidence: emailAuth.spfRecord || `${emailAuth.spfRecordCount} SPF records`,
            confidence: "high",
        });
    }
    else if (emailAuth.spfQualifier === "+all") {
        findings.push({
            label: "Dangerous SPF policy (+all)",
            status: "fail",
            severity: "critical",
            detail: `SPF record ends with +all (${emailAuth.spfRecord}), explicitly authorizing any server on the internet to spoof email from ${emailAuth.checkedDomain}.`,
            evidence: emailAuth.spfRecord,
            confidence: "high",
        });
    }
    else if (emailAuth.spfIsPermissive) {
        findings.push({
            label: `Permissive SPF policy (${emailAuth.spfQualifier === "?all" ? "?all / Neutral" : "missing all"})`,
            status: "fail",
            severity: "high",
            detail: `SPF record (${emailAuth.spfRecord}) uses ${emailAuth.spfQualifier === "?all" ? "?all (Neutral — provides zero spoofing protection)" : "no terminal all mechanism"}. Use -all or ~all with enforced DMARC.`,
            evidence: emailAuth.spfRecord,
            confidence: "high",
        });
    }
    else if (emailAuth.spfQualifier === "~all" && !enforcedDmarc) {
        findings.push({
            label: "SPF uses ~all (softfail) without enforced DMARC",
            status: "warn",
            severity: "low",
            detail: `SPF uses ~all (${emailAuth.spfRecord}). Publishing an enforced DMARC policy (quarantine/reject) makes ~all safe; otherwise consider -all.`,
            evidence: emailAuth.spfRecord,
            confidence: "high",
        });
    }
    else {
        findings.push({
            label: `Valid SPF record (${emailAuth.spfQualifier})`,
            status: "pass",
            detail: `SPF configured on ${emailAuth.checkedDomain} with qualifier ${emailAuth.spfQualifier} (${emailAuth.spfLookupCount} DNS lookup${emailAuth.spfLookupCount === 1 ? "" : "s"}).`,
            evidence: emailAuth.spfRecord,
            confidence: "high",
        });
    }
    if (emailAuth.hasSpf && emailAuth.spfExceedsLookupLimit) {
        findings.push({
            label: `SPF exceeds 10-DNS-lookup limit (${emailAuth.spfLookupCount} lookups)`,
            status: "fail",
            severity: "high",
            detail: `SPF record includes ${emailAuth.spfLookupCount} DNS-lookup mechanisms (exceeds RFC 7208 §4.6.4 hard limit of 10, causing SPF PermError!).`,
            evidence: `${emailAuth.spfLookupCount} DNS-lookup mechanisms`,
            confidence: "high",
        });
    }
    // --- DMARC ---
    if (emailAuth.dmarcLookupFailed) {
        findings.push({
            label: "DMARC lookup unverifiable (DNS timeout)",
            status: "warn",
            severity: "medium",
            detail: `TXT lookup for _dmarc.${emailAuth.checkedDomain} timed out.`,
            evidence: `_dmarc.${emailAuth.checkedDomain} timed out`,
            confidence: null,
            unverifiable: true,
        });
    }
    else if (!emailAuth.hasDmarc) {
        findings.push({
            label: "Missing DMARC record",
            status: "warn",
            severity: "medium",
            detail: `No v=DMARC1 TXT record was found at _dmarc.${emailAuth.checkedDomain}. DMARC prevents domain spoofing and phishing.`,
            evidence: `ENODATA: _dmarc.${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    else if (emailAuth.dmarcRecordCount > 1) {
        findings.push({
            label: `Multiple DMARC records (${emailAuth.dmarcRecordCount})`,
            status: "fail",
            severity: "high",
            detail: `Found ${emailAuth.dmarcRecordCount} v=DMARC1 TXT records at _dmarc.${emailAuth.checkedDomain}. RFC 7489 §6.6.3 requires exactly one DMARC record.`,
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    else if (emailAuth.dmarcPolicy === null) {
        findings.push({
            label: "Invalid DMARC policy tag",
            status: "fail",
            severity: "high",
            detail: `DMARC record (${emailAuth.dmarcRecord}) is missing a valid p=none, p=quarantine, or p=reject tag.`,
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    else if (emailAuth.dmarcPolicyPct === 0) {
        findings.push({
            label: "DMARC policy has pct=0 (unenforced)",
            status: "warn",
            severity: "high",
            detail: `DMARC record (${emailAuth.dmarcRecord}) specifies pct=0, instructing receivers to apply the policy to 0% of messages.`,
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    else if (emailAuth.dmarcPolicy === "none") {
        findings.push({
            label: "DMARC policy set to p=none (monitoring only)",
            status: "warn",
            severity: "medium",
            detail: `DMARC is published with p=none (${emailAuth.dmarcRecord}). Upgrade to p=quarantine or p=reject once legitimate senders pass SPF/DKIM.`,
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    else {
        const pctNote = emailAuth.dmarcPolicyPct !== null && emailAuth.dmarcPolicyPct < 100 ? ` at ${emailAuth.dmarcPolicyPct}%` : "";
        findings.push({
            label: `DMARC enforced (p=${emailAuth.dmarcPolicy}${pctNote})`,
            status: "pass",
            detail: `DMARC actively protects ${emailAuth.checkedDomain} with policy p=${emailAuth.dmarcPolicy}${pctNote}.`,
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    // --- DMARC rua/ruf mailto syntax (RFC 7489) ---
    if (emailAuth.dmarcRuaSyntaxValid === false) {
        findings.push({
            label: "Malformed DMARC reporting URI (rua/ruf)",
            status: "fail",
            severity: "medium",
            detail: emailAuth.dmarcRuaError || "DMARC rua/ruf tag does not use valid mailto: URI syntax.",
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    else if (emailAuth.dmarcRuaSyntaxValid === true) {
        findings.push({
            label: "DMARC aggregate reporting (rua) syntax valid",
            status: "pass",
            detail: "DMARC rua/ruf reporting address follows RFC 7489 mailto: URI syntax.",
            evidence: emailAuth.dmarcRecord,
            confidence: "high",
        });
    }
    // --- DKIM ---
    if (emailAuth.hasDkimOnAnyCommonSelector) {
        findings.push({
            label: `DKIM record verified (${emailAuth.dkimFoundSelector})`,
            status: "pass",
            detail: `Valid non-revoked DKIM public key found at ${emailAuth.dkimFoundSelector}._domainkey.${emailAuth.checkedDomain}.`,
            evidence: `${emailAuth.dkimFoundSelector}._domainkey.${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    else if (emailAuth.hasRevokedDkimRecord) {
        findings.push({
            label: "Revoked DKIM key detected (p=;)",
            status: "warn",
            severity: "medium",
            detail: `A DKIM record was found on a common selector for ${emailAuth.checkedDomain}, but its public key is revoked (empty p=;).`,
            evidence: `p=; on _domainkey.${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    else if (emailAuth.dkimLookupFailed) {
        findings.push({
            label: "DKIM selector probe unverifiable",
            status: "warn",
            severity: "low",
            detail: `DKIM DNS lookup timed out on common selectors for ${emailAuth.checkedDomain}.`,
            evidence: "DNS timeout",
            confidence: null,
            unverifiable: true,
        });
    }
    else {
        findings.push({
            label: "DKIM selector not found on common selectors",
            status: "pass",
            severity: "low",
            detail: `No DKIM record was found on ${emailAuth.dkimSelectorsChecked.length} common selectors (custom provider selectors cannot be enumerated via DNS).`,
            evidence: `Checked ${emailAuth.dkimSelectorsChecked.length} selectors on ${emailAuth.checkedDomain}`,
            confidence: "low",
            unverifiable: true,
        });
    }
    // --- MTA-STS (RFC 8461) ---
    if (emailAuth.mtaStsLookupFailed) {
        findings.push({
            label: "MTA-STS lookup unverifiable",
            status: "warn",
            severity: "low",
            detail: `DNS lookup for _mta-sts.${emailAuth.checkedDomain} timed out.`,
            evidence: `_mta-sts.${emailAuth.checkedDomain}`,
            confidence: null,
            unverifiable: true,
        });
    }
    else if (emailAuth.hasMtaStsDns) {
        if (emailAuth.mtaStsTxtValid === false) {
            findings.push({
                label: "MTA-STS record or policy invalid",
                status: "warn",
                severity: "medium",
                detail: `An MTA-STS record was found at _mta-sts.${emailAuth.checkedDomain}, but the DNS id or /.well-known/mta-sts.txt policy failed RFC 8461 validation.`,
                evidence: `_mta-sts.${emailAuth.checkedDomain} (id=${emailAuth.mtaStsId ?? "missing"}, mode=${emailAuth.mtaStsMode ?? "missing"})`,
                confidence: "high",
            });
        }
        else if (emailAuth.mtaStsMode === "enforce") {
            findings.push({
                label: "MTA-STS enforced (mode=enforce)",
                status: "pass",
                detail: `MTA-STS policy published and enforcing opportunistic-to-strict TLS for inbound mail to ${emailAuth.checkedDomain}.`,
                evidence: `mode=enforce, id=${emailAuth.mtaStsId}`,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `MTA-STS published (${emailAuth.mtaStsMode ? `mode=${emailAuth.mtaStsMode}` : "DNS present"})`,
                status: "pass",
                severity: "low",
                detail: `MTA-STS DNS record found at _mta-sts.${emailAuth.checkedDomain}${emailAuth.mtaStsMode === "testing" ? " in testing mode" : ""}.`,
                evidence: emailAuth.mtaStsMode ? `mode=${emailAuth.mtaStsMode}` : `_mta-sts.${emailAuth.checkedDomain}`,
                confidence: emailAuth.mtaStsMode ? "high" : null,
                unverifiable: !emailAuth.mtaStsMode,
            });
        }
    }
    else {
        findings.push({
            label: "MTA-STS not configured (optional hardening)",
            status: "pass",
            severity: "low",
            detail: `No _mta-sts.${emailAuth.checkedDomain} record found. Optional RFC 8461 MTA-STS prevents TLS downgrade attacks on inbound email.`,
            evidence: `ENODATA: _mta-sts.${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    // --- TLS-RPT (RFC 8460) ---
    if (emailAuth.tlsRptLookupFailed) {
        findings.push({
            label: "TLS-RPT lookup unverifiable",
            status: "warn",
            severity: "low",
            detail: `DNS lookup for _smtp._tls.${emailAuth.checkedDomain} timed out.`,
            evidence: `_smtp._tls.${emailAuth.checkedDomain}`,
            confidence: null,
            unverifiable: true,
        });
    }
    else if (emailAuth.hasTlsRpt) {
        if (emailAuth.tlsRptSyntaxValid === false) {
            findings.push({
                label: "Malformed TLS-RPT record",
                status: "warn",
                severity: "medium",
                detail: `TLS-RPT record at _smtp._tls.${emailAuth.checkedDomain} is missing a valid v=TLSRPTv1 and mailto:/https: rua= destination.`,
                evidence: emailAuth.tlsRptRua || `_smtp._tls.${emailAuth.checkedDomain}`,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: "SMTP TLS Reporting (TLS-RPT) configured",
                status: "pass",
                detail: `Valid RFC 8460 TLS-RPT reporting endpoint published (${emailAuth.tlsRptRua}).`,
                evidence: emailAuth.tlsRptRua,
                confidence: "high",
            });
        }
    }
    else {
        findings.push({
            label: "TLS-RPT not configured (optional hardening)",
            status: "pass",
            severity: "low",
            detail: `No _smtp._tls.${emailAuth.checkedDomain} record found. Optional RFC 8460 TLS-RPT reports mail delivery TLS failures.`,
            evidence: `ENODATA: _smtp._tls.${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    // --- BIMI (default._bimi.<domain> + live SVG Tiny PS check) ---
    if (emailAuth.bimiLookupFailed) {
        findings.push({
            label: "BIMI lookup unverifiable",
            status: "warn",
            severity: "low",
            detail: `DNS lookup for default._bimi.${emailAuth.checkedDomain} timed out.`,
            evidence: `default._bimi.${emailAuth.checkedDomain}`,
            confidence: null,
            unverifiable: true,
        });
    }
    else if (emailAuth.hasBimi) {
        if (!emailAuth.bimiSvgUrl) {
            findings.push({
                label: "BIMI record missing HTTPS SVG URL (l=)",
                status: "warn",
                severity: "medium",
                detail: `BIMI record published at default._bimi.${emailAuth.checkedDomain}, but lacks a valid HTTPS l=...svg logo URL.`,
                evidence: emailAuth.bimiRecord,
                confidence: "high",
            });
        }
        else if (emailAuth.bimiSvgAccessible === false || emailAuth.bimiSvgValid === false) {
            findings.push({
                label: "BIMI logo failed SVG Tiny PS validation",
                status: "warn",
                severity: "medium",
                detail: `BIMI logo (${emailAuth.bimiSvgUrl}) failed verification: ${emailAuth.bimiSvgErrors.slice(0, 3).join("; ") || "inaccessible or invalid SVG"}.`,
                evidence: emailAuth.bimiSvgUrl,
                confidence: "high",
            });
        }
        else if (emailAuth.bimiSvgValid === true) {
            findings.push({
                label: "BIMI configured with valid SVG Tiny PS logo",
                status: "pass",
                detail: `BIMI DNS record published at default._bimi.${emailAuth.checkedDomain} and live SVG Tiny PS logo passed validation.`,
                evidence: emailAuth.bimiSvgUrl,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: "BIMI DNS record published (SVG fetch unverifiable)",
                status: "pass",
                severity: "low",
                detail: `BIMI record found at default._bimi.${emailAuth.checkedDomain} (${emailAuth.bimiSvgUrl}), but the live SVG fetch timed out.`,
                evidence: emailAuth.bimiSvgUrl,
                confidence: null,
                unverifiable: true,
            });
        }
    }
    else {
        findings.push({
            label: "BIMI not configured (optional inbox logo)",
            status: "pass",
            severity: "low",
            detail: `No default._bimi.${emailAuth.checkedDomain} record found. Optional BIMI displays a verified brand logo in supported email clients.`,
            evidence: `ENODATA: default._bimi.${emailAuth.checkedDomain}`,
            confidence: "high",
        });
    }
    return {
        module: buildModule("email-auth", "Email Authentication (SPF/DMARC/DKIM)", `SPF, DMARC, DKIM, MTA-STS, TLS-RPT, and BIMI audit for ${emailAuth.checkedDomain}.`, findings),
        emailAuth,
    };
}
// =============================================================================
// 4. Security Posture Module (Headers, CORS, Redirects, Cookies, Methods, Sensitive Paths)
// =============================================================================
async function buildSecurityModule(snapshot, siteContext, corsProbe, allowLocal = false) {
    const secHeaders = (0, analyze_1.analyzeSecurityHeaders)(snapshot.headers, snapshot.finalUrl, snapshot.html, siteContext, corsProbe);
    const htmlAnalysis = (0, analyze_1.analyzeHtmlStructureAndContent)(snapshot.html, snapshot.headers["x-robots-tag"] || null);
    const redirectAndCookieFindings = (0, analyze_1.analyzeRedirectsAndCookies)(snapshot, siteContext);
    const [httpMethods, sensitivePaths] = await Promise.all([
        (0, network_checks_1.checkHttpMethods)(snapshot.finalUrl, 6000, allowLocal),
        (0, network_checks_1.checkSensitivePaths)(snapshot.finalUrl, snapshot.html, 4500, allowLocal),
    ]);
    const findings = [];
    const cookieIssues = [];
    for (const f of secHeaders.findings) {
        findings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: f.status === "fail" ? "critical" : f.status === "warning" ? "medium" : "low",
            detail: f.detail,
            evidence: null,
            confidence: "high",
        });
    }
    for (const f of redirectAndCookieFindings) {
        if (f.status !== "pass" && /cookie/i.test(f.label)) {
            cookieIssues.push(`${f.label}: ${f.detail}`);
        }
        findings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: /loop|downgrade|https upgrade/i.test(f.label)
                ? "critical"
                : f.status === "fail"
                    ? "high"
                    : f.status === "warning"
                        ? "medium"
                        : "low",
            detail: f.detail,
            evidence: null,
            confidence: "high",
        });
    }
    for (const f of httpMethods.findings) {
        findings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: /TRACE/i.test(f.label) && f.status === "fail" ? "critical" : f.status === "fail" ? "high" : f.status === "warning" ? "medium" : "low",
            detail: f.detail,
            evidence: httpMethods.allowHeader ? `Allow: ${httpMethods.allowHeader}` : null,
            confidence: httpMethods.optionsUnverifiable && !httpMethods.traceVulnerable ? "medium" : "high",
        });
    }
    for (const f of sensitivePaths.findings) {
        const isCrit = sensitivePaths.exposedPaths.some((e) => e.severity === "critical" && f.label === e.label) ||
            /Directory listing enabled/i.test(f.label);
        findings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: isCrit ? "critical" : "high",
            detail: f.detail,
            evidence: sensitivePaths.exposedPaths.length > 0 ? sensitivePaths.exposedPaths.map((e) => e.path).join(", ") : null,
            confidence: "high",
        });
    }
    const summary = sensitivePaths.exposedPaths.length > 0 || httpMethods.traceVulnerable
        ? `Security Grade ${secHeaders.grade} — critical security issue detected; review findings immediately.`
        : `Security Grade ${secHeaders.grade}${secHeaders.metrics.cspQualityScore !== null ? ` · CSP Quality ${secHeaders.metrics.cspQualityScore}/100` : ""} — HTTP security headers, CORS, cookies, redirects, methods, and sensitive path exposure.`;
    return {
        module: buildModule("security-posture", "Web Security Posture", summary, findings),
        secHeaders,
        htmlAnalysis,
        cookieIssues,
    };
}
// =============================================================================
// 5. Site Context & Legal / Trust Pages Module
// =============================================================================
function buildSiteContextModule(url, html, isHomepage, legalPresence) {
    const res = (0, legal_pages_1.analyzeSiteContext)(url, html, isHomepage, legalPresence);
    const findings = res.findings.map((f) => ({
        label: f.label,
        status: normalizeFindingStatus(f.status),
        severity: f.status === "fail" ? "high" : f.status === "warning" ? "medium" : "low",
        detail: f.detail,
        evidence: `Site type: ${res.context.siteType} (${res.context.siteTypeConfidence} confidence)`,
        confidence: res.context.siteTypeConfidence,
    }));
    return {
        module: buildModule("site-context", "Legal, Trust & Site Context", `Classified as ${res.context.siteType} (${res.context.siteTypeConfidence} confidence); privacy, terms, cookie policy, and contact checks.`, findings),
        context: res.context,
    };
}
function evaluateAiCrawlersInRobotsTxt(robotsTxt) {
    const AI_CRAWLERS = [
        "GPTBot",
        "ChatGPT-User",
        "OAI-SearchBot",
        "ClaudeBot",
        "anthropic-ai",
        "PerplexityBot",
        "Google-Extended",
        "Applebot-Extended",
        "CCBot",
        "Bytespider",
    ];
    if (!robotsTxt) {
        return { fetched: false, checkedCrawlers: AI_CRAWLERS, blockedCrawlers: [], blocksAllStar: false };
    }
    const ev = (0, html_parse_1.evaluateRobotsTxt)(robotsTxt, "AudityxeBot", AI_CRAWLERS);
    return {
        fetched: ev.looksLikeValidRobotsTxt,
        checkedCrawlers: AI_CRAWLERS,
        blockedCrawlers: ev.looksLikeValidRobotsTxt ? ev.aiBotsBlocked : [],
        blocksAllStar: ev.looksLikeValidRobotsTxt ? ev.blocksAllCrawlersForStar : false,
    };
}
function buildDeepSignalModules(html, finalUrl, headers, robotsTxt, auxiliary, responseMeta) {
    const xRobots = headers["x-robots-tag"] || null;
    const signals = (0, deep_signals_1.extractDeepSignals)(html, headers["server"] || null, xRobots, finalUrl, responseMeta);
    const htmlAnalysis = (0, analyze_1.analyzeHtmlStructureAndContent)(html, xRobots);
    const siteCtx = (0, site_context_1.detectSiteContext)(finalUrl, html, new URL(finalUrl).pathname === "/");
    const robotsAiCrawlers = evaluateAiCrawlersInRobotsTxt(robotsTxt);
    const modules = [];
    // ── AEO Module (AI Search Readiness: robots.txt AI crawlers + answer readiness + structured data + llms.txt)
    const aeoFindings = [];
    if (robotsAiCrawlers.fetched) {
        if (robotsAiCrawlers.blockedCrawlers.length > 0) {
            aeoFindings.push({
                label: `AI crawlers blocked in robots.txt (${robotsAiCrawlers.blockedCrawlers.length})`,
                status: "warn",
                severity: "medium",
                detail: `robots.txt blocks AI search/answer crawlers: ${robotsAiCrawlers.blockedCrawlers.join(", ")}.`,
                evidence: robotsAiCrawlers.blockedCrawlers.join(", "),
                confidence: "high",
            });
        }
        else {
            aeoFindings.push({
                label: "AI search crawlers permitted in robots.txt",
                status: "pass",
                detail: `No blocking rules found for major AI answer crawlers (checked ${robotsAiCrawlers.checkedCrawlers.length} user-agents).`,
                evidence: "robots.txt permits AI crawlers",
                confidence: "high",
            });
        }
    }
    const sd = signals.structuredData;
    if (sd.blockCount > 0 && sd.types.length > 0) {
        const missingReqCount = Object.keys(sd.missingRequiredFieldsByType).length;
        if (sd.parseErrorCount > 0) {
            aeoFindings.push({
                label: `JSON-LD parse error (${sd.parseErrorCount} block${sd.parseErrorCount === 1 ? "" : "s"})`,
                status: "warn",
                severity: "medium",
                detail: "One or more application/ld+json blocks contain invalid JSON and will be ignored by search and answer engines.",
                evidence: `types=${sd.types.join(", ")}`,
                confidence: "high",
            });
        }
        else if (missingReqCount > 0) {
            const detailStr = Object.entries(sd.missingRequiredFieldsByType)
                .map(([t, fields]) => `${t} (missing: ${fields.join(", ")})`)
                .join("; ");
            aeoFindings.push({
                label: "JSON-LD missing recommended required properties",
                status: "warn",
                severity: "low",
                detail: `Structured data found (${sd.types.join(", ")}), but ${detailStr}.`,
                evidence: detailStr,
                confidence: "high",
            });
        }
        else {
            aeoFindings.push({
                label: `Structured data detected (${sd.types.slice(0, 3).join(", ")})`,
                status: "pass",
                detail: `Valid JSON-LD markup found (${sd.types.join(", ")}).`,
                evidence: sd.types.join(", "),
                confidence: "high",
            });
        }
    }
    else if (!htmlAnalysis.isJsRenderedShell) {
        aeoFindings.push({
            label: "No JSON-LD structured data found",
            status: "warn",
            severity: "low",
            detail: "Adding JSON-LD (Organization, WebSite, Article, FAQPage) improves AI answer extraction and rich snippets.",
            evidence: "0 valid JSON-LD blocks",
            confidence: "high",
        });
    }
    const ar = signals.answerReadiness;
    if (ar.questionHeadingCount > 0 && ar.hasDirectAnswerLead) {
        aeoFindings.push({
            label: "Clear direct-answer formatting",
            status: "pass",
            detail: `Found ${ar.questionHeadingCount} question heading(s) and a concise direct-answer lead.`,
            evidence: ar.questionHeadingSamples.join(" | ") || `${ar.questionHeadingCount} Q headings`,
            confidence: "medium",
        });
    }
    else if (!htmlAnalysis.isJsRenderedShell && !siteCtx.isLoginPage) {
        aeoFindings.push({
            label: "Limited direct-answer formatting for AEO",
            status: "warn",
            severity: "low",
            detail: "Adding concise direct answers beneath descriptive H2/H3 headings improves citability by AI answer engines.",
            evidence: `questionHeadings=${ar.questionHeadingCount}, directAnswerLead=${ar.hasDirectAnswerLead}`,
            confidence: "medium",
        });
    }
    if (auxiliary?.llmsTxt.exists) {
        aeoFindings.push({
            label: "llms.txt published",
            status: "pass",
            detail: auxiliary.llmsTxt.detail,
            evidence: "/llms.txt",
            confidence: "high",
        });
    }
    else if (auxiliary && !auxiliary.llmsTxt.unverifiable) {
        aeoFindings.push({
            label: "No /llms.txt file",
            status: "warn",
            severity: "low",
            detail: "Optional /llms.txt guide not detected.",
            evidence: "/llms.txt not found",
            confidence: "high",
        });
    }
    modules.push(buildModule("aeo", "AI Search & Answer Readiness (AEO)", "AI crawler access, structured data, direct answer structure, and llms.txt.", aeoFindings));
    // ── Accessibility & Semantic HTML Module
    const a11yFindings = [];
    const a11y = signals.accessibility;
    if (!(0, html_parse_1.hasHtml5Doctype)(html)) {
        a11yFindings.push({
            label: "Missing HTML5 DOCTYPE",
            status: "warn",
            severity: "low",
            detail: "Document does not declare <!DOCTYPE html>.",
            evidence: null,
            confidence: "high",
        });
    }
    if (!a11y.htmlLangValue) {
        a11yFindings.push({
            label: "Missing <html lang> attribute",
            status: "warn",
            severity: "medium",
            detail: "Add a valid lang attribute on <html> for screen readers and search engines.",
            evidence: null,
            confidence: "high",
        });
    }
    else {
        a11yFindings.push({
            label: `Language attribute set (${a11y.htmlLangValue})`,
            status: "pass",
            detail: `<html lang="${a11y.htmlLangValue}"> is declared.`,
            evidence: a11y.htmlLangValue,
            confidence: "high",
        });
    }
    if (htmlAnalysis.imagesMissingAlt > 0) {
        a11yFindings.push({
            label: `${htmlAnalysis.imagesMissingAlt} image/map element(s) missing alt attribute`,
            status: "fail",
            severity: "medium",
            detail: "Images or image map areas missing an alt attribute (empty alt=\"\" is valid for decorative images).",
            evidence: `${htmlAnalysis.imagesMissingAlt}/${htmlAnalysis.totalImages} missing alt`,
            confidence: "high",
        });
    }
    else if (htmlAnalysis.totalImages > 0) {
        a11yFindings.push({
            label: "All images include alt attributes",
            status: "pass",
            detail: `All ${htmlAnalysis.totalImages} image elements include an alt attribute.`,
            evidence: `${htmlAnalysis.totalImages}/${htmlAnalysis.totalImages}`,
            confidence: "high",
        });
    }
    if (a11y.inputsWithoutLabel > 0) {
        a11yFindings.push({
            label: `${a11y.inputsWithoutLabel} unlabeled form control(s)`,
            status: "fail",
            severity: "medium",
            detail: "Form inputs, selects, or textareas lack a <label>, aria-label, or aria-labelledby.",
            evidence: `${a11y.inputsWithoutLabel}/${a11y.totalFormInputs} unlabeled`,
            confidence: "high",
        });
    }
    if (!htmlAnalysis.hasSkipLink && !a11y.hasSkipLink && !siteCtx.isLoginPage) {
        a11yFindings.push({
            label: "No skip-to-content link",
            status: "warn",
            severity: "low",
            detail: "A keyboard skip link lets assistive-technology users bypass repetitive navigation.",
            evidence: null,
            confidence: "high",
        });
    }
    if (a11y.positiveTabindexCount > 0) {
        a11yFindings.push({
            label: `Positive tabindex used (${a11y.positiveTabindexCount} elements)`,
            status: "warn",
            severity: "low",
            detail: "Positive tabindex values disrupt natural keyboard focus order.",
            evidence: `${a11y.positiveTabindexCount} elements with tabindex > 0`,
            confidence: "high",
        });
    }
    const emptyControls = a11y.linksWithoutAccessibleName + a11y.buttonsWithoutAccessibleName;
    if (emptyControls > 0) {
        a11yFindings.push({
            label: `${emptyControls} empty link(s) or button(s) without accessible name`,
            status: "warn",
            severity: "medium",
            detail: "Links or buttons without text, aria-label, or labelled icon/title are unreadable to screen readers.",
            evidence: `${a11y.linksWithoutAccessibleName} links, ${a11y.buttonsWithoutAccessibleName} buttons`,
            confidence: "high",
        });
    }
    if (a11y.ariaHiddenOnBodyOrHtml) {
        a11yFindings.push({
            label: "aria-hidden=\"true\" set on <html> or <body>",
            status: "fail",
            severity: "critical",
            detail: "Hiding the root document from assistive technologies makes the entire page invisible to screen readers.",
            evidence: "aria-hidden=true on html/body",
            confidence: "high",
        });
    }
    if (a11y.suppressesFocusOutlineWithoutReplacement) {
        a11yFindings.push({
            label: "Focus outline suppressed without visible replacement",
            status: "warn",
            severity: "low",
            detail: 'Inline styles suppress focus outline (outline: none) without an inline :focus replacement — verify external CSS provides a visible focus indicator.',
            evidence: "outline: none in inline styles",
            confidence: a11y.hasExternalStylesheets ? "low" : "medium",
        });
    }
    // ── WCAG 2.2 Static DOM Quick-Wins
    if (a11y.ariaTypoIssues.length > 0) {
        a11yFindings.push({
            label: `Invalid or misspelled aria-* attribute(s) (${a11y.ariaTypoIssues.length})`,
            status: "fail",
            severity: "medium",
            detail: `Detected invalid ARIA attribute(s) that break assistive technologies: ${a11y.ariaTypoIssues.join(", ")} (WCAG 4.1.2).`,
            evidence: a11y.ariaTypoIssues.join(", "),
            confidence: "high",
        });
    }
    if (a11y.duplicateIdCount > 0) {
        a11yFindings.push({
            label: `Duplicate HTML id attribute(s) (${a11y.duplicateIdCount})`,
            status: "warn",
            severity: "medium",
            detail: `Found ${a11y.duplicateIdCount} id value(s) used on multiple elements (${a11y.duplicateIds.slice(0, 5).join(", ")}), which breaks label associations and ARIA references (WCAG 4.1.1).`,
            evidence: a11y.duplicateIds.slice(0, 6).join(", "),
            confidence: "high",
        });
    }
    if (!a11y.hasMainLandmark && !htmlAnalysis.isJsRenderedShell && signals.htmlStructure.totalElementCount >= 15) {
        a11yFindings.push({
            label: "Missing <main> landmark",
            status: "warn",
            severity: "medium",
            detail: "Page does not declare a <main> element or role=\"main\" landmark for assistive-technology navigation (WCAG 1.3.1).",
            evidence: "No <main> or [role=\"main\"]",
            confidence: "high",
        });
    }
    if (a11y.emptyHeadingCount > 0) {
        a11yFindings.push({
            label: `${a11y.emptyHeadingCount} empty heading element(s)`,
            status: "warn",
            severity: "medium",
            detail: `Found ${a11y.emptyHeadingCount} heading tag(s) with no visible text or accessible label, confusing screen-reader heading outlines (WCAG 2.4.6).`,
            evidence: `${a11y.emptyHeadingCount} empty headings`,
            confidence: "high",
        });
    }
    if (a11y.javascriptVoidLinkCount > 0) {
        a11yFindings.push({
            label: `${a11y.javascriptVoidLinkCount} javascript:void(0) link(s)`,
            status: "warn",
            severity: "low",
            detail: `Found ${a11y.javascriptVoidLinkCount} anchor link(s) using javascript:void(0) href — use a real <button> for interactive actions.`,
            evidence: `${a11y.javascriptVoidLinkCount} links`,
            confidence: "high",
        });
    }
    if (a11y.missingAutocompleteCount > 0) {
        a11yFindings.push({
            label: `${a11y.missingAutocompleteCount} identity/login field(s) missing autocomplete`,
            status: "warn",
            severity: "medium",
            detail: `Form input(s) (${a11y.missingAutocompleteFields.join(", ")}) lack standard HTML autocomplete tokens (WCAG 1.3.5 Identify Input Purpose).`,
            evidence: a11y.missingAutocompleteFields.join(", "),
            confidence: "high",
        });
    }
    else if (a11y.totalFormInputs > 0) {
        a11yFindings.push({
            label: "Form identity fields use autocomplete attributes",
            status: "pass",
            detail: "Login and identity inputs provide valid autocomplete tokens (WCAG 1.3.5).",
            evidence: "autocomplete verified",
            confidence: "high",
        });
    }
    modules.push(buildModule("accessibility", "Accessibility & Semantic HTML", "Alt attributes, form labels, heading hierarchy, WCAG 2.2 DOM checks, and keyboard accessibility.", a11yFindings));
    // ── Mobile Readiness Module
    const mobFindings = [];
    const mob = signals.mobile;
    if (!mob.viewportContent) {
        mobFindings.push({
            label: "Missing viewport meta tag",
            status: "fail",
            severity: "high",
            detail: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> for mobile rendering.',
            evidence: null,
            confidence: "high",
        });
    }
    else {
        if (!mob.viewportHasWidthDevice) {
            mobFindings.push({
                label: "Viewport missing width=device-width",
                status: "warn",
                severity: "medium",
                detail: `Viewport is "${mob.viewportContent}" without width=device-width.`,
                evidence: mob.viewportContent,
                confidence: "high",
            });
        }
        else {
            mobFindings.push({
                label: "Mobile viewport configured",
                status: "pass",
                detail: `Viewport set (${mob.viewportContent}).`,
                evidence: mob.viewportContent,
                confidence: "high",
            });
        }
        if (!mob.viewportAllowsUserScaling) {
            mobFindings.push({
                label: "Pinch-to-zoom disabled in viewport",
                status: "warn",
                severity: "medium",
                detail: `Viewport "${mob.viewportContent}" disables zooming (violates WCAG 1.4.4).`,
                evidence: mob.viewportContent,
                confidence: "high",
            });
        }
    }
    if (mob.appleTouchIconCount > 0 || mob.hasMaskIcon) {
        mobFindings.push({
            label: "Touch / mobile app icon declared",
            status: "pass",
            detail: `${mob.appleTouchIconCount} apple-touch-icon(s)${mob.hasMaskIcon ? " + mask-icon" : ""} declared.`,
            evidence: mob.touchIconSizes.join(", ") || "present",
            confidence: "high",
        });
    }
    modules.push(buildModule("mobile", "Mobile Readiness", "Viewport configuration, zoom accessibility, responsive layout hints, and touch icons.", mobFindings));
    // ── Social Meta & Branding Module
    const smFindings = [];
    const sm = signals.socialMeta;
    const ogTitle = (0, html_parse_1.parseHtmlDocument)(html, finalUrl).getMetaByProperty("og:title");
    const ogDesc = (0, html_parse_1.parseHtmlDocument)(html, finalUrl).getMetaByProperty("og:description");
    if (ogTitle && ogDesc && sm.ogImageUrl) {
        smFindings.push({
            label: "Complete Open Graph & social preview metadata",
            status: "pass",
            detail: "og:title, og:description, and og:image are all present.",
            evidence: sm.ogImageUrl,
            confidence: "high",
        });
    }
    else {
        const missing = [];
        if (!ogTitle)
            missing.push("og:title");
        if (!ogDesc)
            missing.push("og:description");
        if (!sm.ogImageUrl)
            missing.push("og:image");
        if (!htmlAnalysis.isJsRenderedShell) {
            smFindings.push({
                label: `Incomplete social share tags (missing ${missing.join(", ")})`,
                status: "warn",
                severity: "low",
                detail: `Missing Open Graph tag(s): ${missing.join(", ")}. Rich previews appear broken on X, LinkedIn, and Slack.`,
                evidence: `Missing: ${missing.join(", ")}`,
                confidence: "high",
            });
        }
    }
    if (htmlAnalysis.hasCanonical) {
        smFindings.push({
            label: "Canonical URL declared",
            status: "pass",
            detail: 'A <link rel="canonical"> element is declared.',
            evidence: (0, html_parse_1.parseHtmlDocument)(html, finalUrl).getLinkByRel("canonical"),
            confidence: "high",
        });
    }
    else if (!htmlAnalysis.isJsRenderedShell) {
        smFindings.push({
            label: "No canonical URL tag",
            status: "warn",
            severity: "low",
            detail: 'Add <link rel="canonical" href="..."> to prevent duplicate-content ambiguity.',
            evidence: null,
            confidence: "high",
        });
    }
    // SEO v2: Canonical vs og:url mismatch
    const seoAdv = signals.seoAdvanced;
    if (seoAdv.canonicalVsOgUrlMismatch) {
        smFindings.push({
            label: "Canonical URL and og:url mismatch",
            status: "warn",
            severity: "medium",
            detail: `<link rel="canonical"> (${seoAdv.canonicalUrl}) and <meta property="og:url"> (${seoAdv.ogUrl}) point to different URLs, diluting social shares and canonical signals.`,
            evidence: `canonical=${seoAdv.canonicalUrl} vs og:url=${seoAdv.ogUrl}`,
            confidence: "high",
        });
    }
    else if (seoAdv.canonicalUrl && seoAdv.ogUrl) {
        smFindings.push({
            label: "Canonical URL and og:url aligned",
            status: "pass",
            detail: "Both canonical link and og:url reference the same canonical target.",
            evidence: seoAdv.canonicalUrl,
            confidence: "high",
        });
    }
    // SEO v2: hreflang validation
    if (seoAdv.hreflangCount > 0) {
        if (seoAdv.hreflangIssues.length > 0) {
            smFindings.push({
                label: `hreflang validation issue(s) (${seoAdv.hreflangIssues.length})`,
                status: "warn",
                severity: "medium",
                detail: seoAdv.hreflangIssues.join("; ") + ".",
                evidence: seoAdv.hreflangIssues.join(" | "),
                confidence: "high",
            });
        }
        else {
            smFindings.push({
                label: `hreflang cluster valid (${seoAdv.hreflangCount} alternate link(s))`,
                status: "pass",
                detail: `All ${seoAdv.hreflangCount} hreflang annotations use valid ISO-639-1 codes, absolute URLs${seoAdv.hreflangHasXDefault ? ", and x-default" : ""}.`,
                evidence: `${seoAdv.hreflangCount} hreflang links`,
                confidence: "high",
            });
        }
    }
    // SEO v2: RSS / Atom feed autodiscovery
    if (seoAdv.feedAutodiscoveryUrls.length > 0) {
        smFindings.push({
            label: `RSS/Atom feed autodiscovered (${seoAdv.feedAutodiscoveryUrls.length})`,
            status: "pass",
            detail: `Autodiscovery link present (${seoAdv.feedAutodiscoveryUrls.map((f) => `${f.type}: ${f.url}`).join(", ")}).`,
            evidence: seoAdv.feedAutodiscoveryUrls[0].url,
            confidence: "high",
        });
    }
    modules.push(buildModule("social-meta", "Social Preview & Meta Tags", "Open Graph, Twitter Card, canonical URL, hreflang, feeds, and meta tag completeness.", smFindings));
    // ── HTML Performance & Delivery Hygiene Module (Zero-API)
    const hpFindings = [];
    const hp = signals.htmlPerformance;
    if (hp.renderBlockingHeadScripts.length > 0) {
        hpFindings.push({
            label: `${hp.renderBlockingHeadScripts.length} render-blocking <script> tag(s) in <head>`,
            status: "warn",
            severity: hp.renderBlockingHeadScripts.length >= 2 ? "high" : "medium",
            detail: `Found ${hp.renderBlockingHeadScripts.length} synchronous <script src> in <head> without defer, async, or type="module": ${hp.renderBlockingHeadScripts.slice(0, 3).join(", ")}.`,
            evidence: hp.renderBlockingHeadScripts.slice(0, 3).join(", "),
            confidence: "high",
        });
    }
    else {
        hpFindings.push({
            label: "No render-blocking scripts in <head>",
            status: "pass",
            detail: "All external <head> scripts use defer, async, or type=\"module\".",
            evidence: "0 render-blocking head scripts",
            confidence: "high",
        });
    }
    if (hp.heroImgMissingFetchPriority > 0) {
        hpFindings.push({
            label: `Hero/above-the-fold image missing fetchpriority="high" (${hp.heroImgMissingFetchPriority})`,
            status: "warn",
            severity: "low",
            detail: `Above-the-fold image(s) (${hp.heroImgMissingFetchPrioritySamples.join(", ")}) lack fetchpriority="high", which can delay LCP discovery.`,
            evidence: hp.heroImgMissingFetchPrioritySamples.join(", "),
            confidence: "medium",
        });
    }
    else if (hp.heroImgCount > 0) {
        hpFindings.push({
            label: "Above-the-fold hero image prioritized (fetchpriority=\"high\")",
            status: "pass",
            detail: "Hero image(s) declare fetchpriority=\"high\" for faster LCP loading.",
            evidence: `${hp.heroImgCount} hero image(s)`,
            confidence: "high",
        });
    }
    if (hp.excessivePreloads) {
        hpFindings.push({
            label: `Excessive <link rel="preload"> hints (${hp.preloadCount})`,
            status: "warn",
            severity: "low",
            detail: `Found ${hp.preloadCount} preload hints (>4 recommended). Excessive preloading competes with critical LCP resources.`,
            evidence: `${hp.preloadCount} preload links`,
            confidence: "high",
        });
    }
    else if (hp.preloadCount > 0) {
        hpFindings.push({
            label: `Preload hints well-scoped (${hp.preloadCount})`,
            status: "pass",
            detail: `${hp.preloadCount} <link rel="preload"> hint(s) declared.`,
            evidence: `${hp.preloadCount} preload links`,
            confidence: "high",
        });
    }
    if (hp.fontDisplaySwapChecked) {
        if (hp.googleFontsMissingDisplaySwap > 0 || hp.inlineFontFaceMissingDisplaySwap > 0) {
            const parts = [];
            if (hp.googleFontsMissingDisplaySwap > 0)
                parts.push(`${hp.googleFontsMissingDisplaySwap} Google Fonts link(s) missing display=swap`);
            if (hp.inlineFontFaceMissingDisplaySwap > 0)
                parts.push(`${hp.inlineFontFaceMissingDisplaySwap} @font-face rule(s) missing font-display: swap`);
            hpFindings.push({
                label: "Font loading missing font-display: swap",
                status: "warn",
                severity: "low",
                detail: `${parts.join("; ")}. Without font-display: swap, text can remain invisible (FOIT) while webfonts download.`,
                evidence: parts.join("; "),
                confidence: "high",
            });
        }
        else {
            hpFindings.push({
                label: "Webfont display swap configured",
                status: "pass",
                detail: "Detected webfont declarations use font-display: swap.",
                evidence: "font-display: swap",
                confidence: "high",
            });
        }
    }
    if (hp.isCompressed === true) {
        hpFindings.push({
            label: `Transfer compression active (${hp.contentEncoding || hp.transferEncoding})`,
            status: "pass",
            detail: `HTML response is compressed (${hp.contentEncoding || hp.transferEncoding}).`,
            evidence: `Content-Encoding: ${hp.contentEncoding || hp.transferEncoding}`,
            confidence: "high",
        });
    }
    else if (hp.isCompressed === false && (hp.htmlSizeBytes ?? 0) >= 1024) {
        hpFindings.push({
            label: "HTML response served uncompressed",
            status: "warn",
            severity: "medium",
            detail: `HTML response (${hp.htmlSizeBytes} bytes) was delivered without Content-Encoding: br or gzip.`,
            evidence: `bytes=${hp.htmlSizeBytes}, content-encoding=none`,
            confidence: "high",
        });
    }
    if (hp.supportsHttp3Hint) {
        hpFindings.push({
            label: "HTTP/3 advertised via Alt-Svc",
            status: "pass",
            detail: `Server advertises HTTP/3 support (${hp.altSvcHeader}).`,
            evidence: hp.altSvcHeader,
            confidence: "high",
        });
    }
    modules.push(buildModule("html-performance", "HTML Performance & Delivery Hygiene", "Render-blocking head scripts, LCP fetchpriority, preload budget, font-display, transfer compression, and HTTP/3 hints.", hpFindings));
    // ── Tech Stack, SRI & Build Hygiene Module
    const vcFindings = [];
    const vc = signals.vibeCoded;
    const tech = signals.techStack;
    const techList = [
        tech.hostingProvider,
        tech.detectedCMS,
        ...tech.detectedFrameworks,
        ...tech.detectedCssFrameworks,
        ...tech.detectedCDNs,
    ].filter((x) => !!x);
    const uniqueTech = Array.from(new Set(techList));
    // Calibrated vibe-coded detection: only warn when weighted signal score >= 4.0 (never flag normal Inter/Tailwind!)
    if (vc.totalSignalCount >= 4.0) {
        const signalsSummary = [];
        if (vc.purpleBlueGradientHints > 0)
            signalsSummary.push(`${vc.purpleBlueGradientHints} purple-blue gradient(s)`);
        if (vc.gradientTextHints > 0)
            signalsSummary.push("gradient text");
        if (vc.glassmorphismHints > 0)
            signalsSummary.push("glassmorphism blur");
        if (vc.emojiInHeadingOrButtonCount > 0)
            signalsSummary.push(`${vc.emojiInHeadingOrButtonCount} emoji in heading/CTA`);
        if (vc.pillBadgeAboveHeadingHints > 0)
            signalsSummary.push("pill badge above heading");
        if (vc.loremIpsumHint)
            signalsSummary.push("placeholder lorem ipsum");
        if (vc.buzzwordsFound.length > 0)
            signalsSummary.push(`buzzwords: ${vc.buzzwordsFound.slice(0, 3).join(", ")}`);
        vcFindings.push({
            label: `AI/vibe-coded template patterns detected (weighted score ${vc.totalSignalCount})`,
            status: "warn",
            severity: "low",
            detail: `Multiple AI-template signals detected: ${signalsSummary.join("; ")}.`,
            evidence: signalsSummary.join(" | "),
            confidence: "medium",
        });
    }
    else {
        vcFindings.push({
            label: "Clean build & design hygiene",
            status: "pass",
            detail: uniqueTech.length > 0
                ? `Detected stack: ${uniqueTech.slice(0, 6).join(", ")}.`
                : "No AI-template boilerplate or broken visual hygiene signals detected.",
            evidence: uniqueTech.join(", ") || null,
            confidence: "medium",
        });
    }
    if (signals.linkSafety.blankTargetMissingNoopener > 0) {
        vcFindings.push({
            label: `${signals.linkSafety.blankTargetMissingNoopener} target="_blank" link(s) missing rel="noopener"`,
            status: "warn",
            severity: "low",
            detail: 'Add rel="noopener noreferrer" on external target="_blank" links (unquoted rel=noopener is recognized as valid).',
            evidence: `${signals.linkSafety.blankTargetMissingNoopener} links`,
            confidence: "high",
        });
    }
    if (signals.sri.crossOriginScriptsMissingIntegrity > 0) {
        vcFindings.push({
            label: `${signals.sri.crossOriginScriptsMissingIntegrity} cross-origin script(s) without SRI`,
            status: "warn",
            severity: "low",
            detail: "External scripts loaded from third-party origins can use Subresource Integrity (integrity=\"sha384-...\") where static.",
            evidence: `${signals.sri.crossOriginScriptsMissingIntegrity} external script(s)`,
            confidence: "medium",
        });
    }
    if (signals.linkSafety.metaRobotsVsHeaderConflict) {
        vcFindings.push({
            label: "Conflicting robots indexing directives (meta vs X-Robots-Tag)",
            status: "warn",
            severity: "high",
            detail: `HTML meta robots and HTTP X-Robots-Tag disagree on indexing directives (${signals.linkSafety.xRobotsTagValue}).`,
            evidence: signals.linkSafety.xRobotsTagValue,
            confidence: "high",
        });
    }
    modules.push(buildModule("tech-hygiene", "Tech Stack, SRI & Build Hygiene", "Framework detection, Subresource Integrity, link security, and template signals.", vcFindings));
    return { modules, signals, robotsAiCrawlers };
}
// =============================================================================
// 7. PageSpeed / Lighthouse Module (includes INP, Desktop Scores, ScoreDisplayMode filtering!)
// =============================================================================
function buildPageSpeedModule(psi) {
    const findings = [];
    if (!psi.fetched) {
        findings.push({
            label: "Lighthouse / PageSpeed Insights unavailable",
            status: "warn",
            severity: "medium",
            detail: psi.errorMessage || "PageSpeed Insights was not run or failed.",
            evidence: psi.errorMessage,
            confidence: null,
            unverifiable: true,
        });
        return buildModule("lighthouse", "Lighthouse Performance & Vitals", "PageSpeed Insights could not be verified.", findings);
    }
    const perf = psi.performanceScore;
    if (perf !== null) {
        const status = perf >= 90 ? "pass" : perf >= 50 ? "warn" : "fail";
        findings.push({
            label: `Mobile Lighthouse Performance: ${perf}/100`,
            status,
            severity: status === "fail" ? "high" : status === "warn" ? "medium" : "low",
            detail: `Lab mobile performance score ${perf}/100${psi.desktopPerformanceScore != null ? ` (desktop: ${psi.desktopPerformanceScore}/100)` : ""}.`,
            evidence: `mobile=${perf}, desktop=${psi.desktopPerformanceScore ?? "n/a"}`,
            confidence: "high",
        });
    }
    if (psi.desktopPerformanceScore !== null && psi.desktopPerformanceScore !== undefined) {
        findings.push({
            label: `Desktop Lighthouse Performance: ${psi.desktopPerformanceScore}/100`,
            status: psi.desktopPerformanceScore >= 90 ? "pass" : psi.desktopPerformanceScore >= 50 ? "warn" : "fail",
            severity: psi.desktopPerformanceScore < 50 ? "medium" : "low",
            detail: `Desktop viewport Lighthouse performance score ${psi.desktopPerformanceScore}/100 (accessibility: ${psi.desktopAccessibilityScore ?? "n/a"}, SEO: ${psi.desktopSeoScore ?? "n/a"}).`,
            evidence: `desktopPerformance=${psi.desktopPerformanceScore}`,
            confidence: "high",
        });
    }
    const cwv = psi.coreWebVitals;
    if (cwv.lcpMs !== null) {
        findings.push({
            label: `LCP: ${(cwv.lcpMs / 1000).toFixed(2)}s`,
            status: cwv.lcpMs <= 2500 ? "pass" : cwv.lcpMs <= 4000 ? "warn" : "fail",
            severity: cwv.lcpMs > 4000 ? "high" : "medium",
            detail: `Largest Contentful Paint is ${(cwv.lcpMs / 1000).toFixed(2)}s (good <= 2.5s).`,
            evidence: `${cwv.lcpMs} ms`,
            confidence: "high",
        });
    }
    if (cwv.clsScore !== null) {
        findings.push({
            label: `CLS: ${cwv.clsScore.toFixed(3)}`,
            status: cwv.clsScore <= 0.1 ? "pass" : cwv.clsScore <= 0.25 ? "warn" : "fail",
            severity: cwv.clsScore > 0.25 ? "high" : "medium",
            detail: `Cumulative Layout Shift is ${cwv.clsScore.toFixed(3)} (good <= 0.1).`,
            evidence: `${cwv.clsScore}`,
            confidence: "high",
        });
    }
    if (cwv.tbtMs !== null) {
        findings.push({
            label: `TBT: ${cwv.tbtMs}ms`,
            status: cwv.tbtMs <= 200 ? "pass" : cwv.tbtMs <= 600 ? "warn" : "fail",
            severity: cwv.tbtMs > 600 ? "high" : "medium",
            detail: `Total Blocking Time is ${cwv.tbtMs}ms (good <= 200ms).`,
            evidence: `${cwv.tbtMs} ms`,
            confidence: "high",
        });
    }
    if (cwv.inpMs !== null && cwv.inpMs !== undefined) {
        findings.push({
            label: `INP: ${cwv.inpMs}ms`,
            status: cwv.inpMs <= 200 ? "pass" : cwv.inpMs <= 500 ? "warn" : "fail",
            severity: cwv.inpMs > 500 ? "high" : "medium",
            detail: `Interaction to Next Paint is ${cwv.inpMs}ms (good <= 200ms).`,
            evidence: `${cwv.inpMs} ms`,
            confidence: "high",
        });
    }
    if (psi.fieldData?.available) {
        const fd = psi.fieldData;
        findings.push({
            label: `Real-world Chrome CrUX (${fd.scope || "origin"}): ${fd.overallCategory || "reported"}`,
            status: fd.overallCategory === "SLOW" ? "fail" : fd.overallCategory === "AVERAGE" ? "warn" : "pass",
            severity: fd.overallCategory === "SLOW" ? "high" : "medium",
            detail: [
                fd.lcpMs != null ? `LCP ${(fd.lcpMs / 1000).toFixed(2)}s` : null,
                fd.clsScore != null ? `CLS ${fd.clsScore.toFixed(3)}` : null,
                fd.inpMs != null ? `INP ${fd.inpMs}ms` : null,
            ]
                .filter(Boolean)
                .join(", "),
            evidence: `scope=${fd.scope}, lcp=${fd.lcpMs}, cls=${fd.clsScore}, inp=${fd.inpMs}`,
            confidence: "high",
        });
    }
    for (const issue of psi.topIssues.slice(0, 4)) {
        findings.push({
            label: issue.title,
            status: "warn",
            severity: "low",
            detail: issue.description,
            evidence: issue.id,
            confidence: "high",
        });
    }
    return buildModule("lighthouse", "Lighthouse Performance & Vitals", "Lab mobile & desktop Lighthouse scores, Core Web Vitals, and CrUX field data.", findings);
}
// =============================================================================
// 8. Standalone CrUX Field Data Module (reports `not_enabled` clearly!)
// =============================================================================
function buildCruxModule(crux) {
    const findings = [];
    if (!crux.available) {
        if (crux.reason === "not_configured" || crux.reason === "not_enabled") {
            findings.push({
                label: crux.reason === "not_enabled"
                    ? "Chrome UX Report API not enabled on API key"
                    : "Chrome UX Report API key not configured",
                status: "warn",
                severity: "low",
                detail: crux.reason === "not_enabled"
                    ? "Your Google Cloud API key does not have the Chrome UX Report API enabled. Enable it in Google Cloud Console to unlock real-user Chrome field data."
                    : "Configure a CrUX (or PageSpeed) API key to view real-user Chrome Core Web Vitals field data.",
                evidence: crux.reason,
                confidence: null,
                unverifiable: true,
            });
            return buildModule("crux", "Real-User Core Web Vitals (CrUX)", "Chrome UX Report is not configured or not enabled.", findings);
        }
        findings.push({
            label: crux.reason === "no_data" ? "No Chrome UX Report data for this site" : "Chrome UX Report request failed",
            status: "warn",
            severity: "low",
            detail: crux.reason === "no_data"
                ? "Google CrUX does not publish enough real-world Chrome traffic data for this URL or origin."
                : "The Chrome UX Report API request failed or timed out.",
            evidence: crux.reason,
            confidence: null,
            unverifiable: true,
        });
        return buildModule("crux", "Real-User Core Web Vitals (CrUX)", "No verified CrUX field data available.", findings);
    }
    for (const m of crux.metrics) {
        const valStr = m.unit === "ms" ? `${(m.p75 / 1000).toFixed(2)}s` : `${m.p75.toFixed(3)}`;
        const verdict = m.verdict || m.rating || "good";
        findings.push({
            label: `${m.label} (p75): ${valStr}`,
            status: verdict === "poor" ? "fail" : verdict === "needs-improvement" ? "warn" : "pass",
            severity: verdict === "poor" ? "high" : verdict === "needs-improvement" ? "medium" : "low",
            detail: `Real-user Chrome p75 ${m.label} is ${valStr} (${verdict}${crux.scope ? `, ${crux.scope}-level` : ""}).`,
            evidence: `p75=${m.p75} (${m.unit})`,
            confidence: "high",
        });
    }
    return buildModule("crux", "Real-User Core Web Vitals (CrUX)", `Real Chrome user field data (${crux.scope || "origin"}-level${crux.collectionPeriod?.lastDate ? `, through ${crux.collectionPeriod.lastDate}` : ""}).`, findings);
}
// =============================================================================
// 9. SEO / Crawling Module & Auxiliary Technical Files Module (wired to AuditMode!)
// =============================================================================
async function buildTechnicalAndSeoModules(finalUrl, html, htmlAnalysis, mode, allowLocal = false) {
    const findings = [];
    const auxFindings = [];
    const origin = new URL(finalUrl).origin;
    const modeCfg = audit_modes_1.AUDIT_MODES[mode];
    const modeLimits = {
        pageLimit: modeCfg.maxPages,
        concurrency: modeCfg.maxConcurrentFetches,
        timeoutMs: modeCfg.requestTimeoutMs,
        allowLocal,
    };
    const [robotsRes, auxRes, brokenLinksRes, imagesRes, crawlRes] = await Promise.all([
        (async () => {
            try {
                const r = await (0, url_safety_1.fetchSafe)(`${origin}/robots.txt`, {
                    timeoutMs: 4000,
                    allowLocal,
                    headers: { "User-Agent": "Mozilla/5.0 (compatible; AudityxeBot/1.0; +https://audityxe.com)" },
                });
                if (!r.ok)
                    return null;
                const ct = (r.headers.get("content-type") || "").toLowerCase();
                const txt = await r.text().catch(() => "");
                if (/<html[\s>]|<!doctype html/i.test(txt) && !/user-agent\s*:/i.test(txt))
                    return null;
                if (ct.includes("text/html") && !/user-agent\s*:/i.test(txt))
                    return null;
                return txt;
            }
            catch {
                return null;
            }
        })(),
        (0, network_checks_1.checkAuxiliaryFiles)(html, finalUrl, 4000, allowLocal),
        (0, network_checks_1.checkBrokenLinks)(html, finalUrl, 4000, allowLocal),
        (0, network_checks_1.checkImages)(html, finalUrl, 10, 4000, allowLocal),
        (async () => {
            if (mode === "ultra")
                return (0, site_crawl_max_1.crawlSiteMax)(finalUrl, { mode: "ultra", ...modeLimits, maxDepth: modeCfg.maxDepth, retries: modeCfg.retries });
            if (mode === "max")
                return (0, site_crawl_max_1.crawlSiteMax)(finalUrl, { mode: "max", ...modeLimits, maxDepth: modeCfg.maxDepth, retries: modeCfg.retries });
            if (mode === "deep")
                return (0, site_crawl_deep_1.crawlSiteDeep)(finalUrl, { pageLimit: modeLimits.pageLimit, timeoutMs: modeLimits.timeoutMs, allowLocal });
            return (0, site_crawl_1.crawlSite)(finalUrl, { pageLimit: modeLimits.pageLimit, concurrency: modeLimits.concurrency, timeoutMs: modeLimits.timeoutMs, allowLocal });
        })(),
    ]);
    if (htmlAnalysis.isNoindex) {
        findings.push({
            label: "Page is set to noindex",
            status: "fail",
            severity: "critical",
            detail: "A noindex or none directive in X-Robots-Tag or meta robots prevents search engines from indexing this page.",
            evidence: "noindex/none directive detected",
            confidence: "high",
        });
    }
    else {
        findings.push({
            label: "Page is indexable",
            status: "pass",
            detail: "No noindex directive in X-Robots-Tag or meta robots.",
            evidence: "indexable",
            confidence: "high",
        });
    }
    if (htmlAnalysis.isJsRenderedShell) {
        findings.push({
            label: "Client-rendered JavaScript shell detected",
            status: "warn",
            severity: "low",
            detail: "The initial HTML response is a JS app shell (minimal static visible text). Ensure critical SEO metadata is server-rendered or pre-rendered for crawlers.",
            evidence: `static wordCount=${htmlAnalysis.wordCount}`,
            confidence: "medium",
        });
    }
    else {
        if (htmlAnalysis.titleLength >= 10 && htmlAnalysis.titleLength <= 70) {
            findings.push({
                label: `Title tag well-sized (${htmlAnalysis.titleLength} chars)`,
                status: "pass",
                detail: `Title: "${htmlAnalysis.titleText}".`,
                evidence: htmlAnalysis.titleText,
                confidence: "high",
            });
        }
        else if (htmlAnalysis.titleLength === 0) {
            findings.push({
                label: "Missing <title> tag",
                status: "fail",
                severity: "high",
                detail: "The page has no non-empty <title> element.",
                evidence: null,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `Title length suboptimal (${htmlAnalysis.titleLength} chars)`,
                status: "warn",
                severity: "low",
                detail: `Title is ${htmlAnalysis.titleLength} characters ("${htmlAnalysis.titleText}"). Aim for 30–60 characters.`,
                evidence: htmlAnalysis.titleText,
                confidence: "high",
            });
        }
        if (htmlAnalysis.metaDescriptionLength >= 70 && htmlAnalysis.metaDescriptionLength <= 170) {
            findings.push({
                label: `Meta description present (${htmlAnalysis.metaDescriptionLength} chars)`,
                status: "pass",
                detail: "Meta description is present and well-sized for search snippets.",
                evidence: htmlAnalysis.metaDescription.slice(0, 120),
                confidence: "high",
            });
        }
        else if (htmlAnalysis.metaDescriptionLength === 0) {
            findings.push({
                label: "Missing meta description",
                status: "warn",
                severity: "medium",
                detail: 'Add a 120–160 character <meta name="description"> to improve search click-through rate.',
                evidence: null,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `Meta description length (${htmlAnalysis.metaDescriptionLength} chars)`,
                status: "warn",
                severity: "low",
                detail: "Meta description is shorter or longer than the recommended 120–160 characters.",
                evidence: htmlAnalysis.metaDescription.slice(0, 120),
                confidence: "high",
            });
        }
        if (htmlAnalysis.h1Count === 1) {
            findings.push({
                label: "Single <h1> heading present",
                status: "pass",
                detail: `H1: "${htmlAnalysis.h1Texts[0] || ""}".`,
                evidence: htmlAnalysis.h1Texts[0] || null,
                confidence: "high",
            });
        }
        else if (htmlAnalysis.h1Count === 0) {
            findings.push({
                label: "Missing <h1> heading",
                status: "fail",
                severity: "medium",
                detail: "No <h1> heading found in the rendered HTML.",
                evidence: null,
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `Multiple <h1> headings (${htmlAnalysis.h1Count})`,
                status: "warn",
                severity: "low",
                detail: `Found ${htmlAnalysis.h1Count} <h1> elements; a single primary <h1> gives clearer document structure.`,
                evidence: htmlAnalysis.h1Texts.slice(0, 3).join(" | "),
                confidence: "high",
            });
        }
    }
    if (htmlAnalysis.headingOrderIssues.length > 0) {
        findings.push({
            label: "Heading hierarchy skips levels",
            status: "warn",
            severity: "low",
            detail: htmlAnalysis.headingOrderIssues.join(" "),
            evidence: htmlAnalysis.headingOrderIssues.join(" | "),
            confidence: "high",
        });
    }
    if (htmlAnalysis.hasCanonical) {
        findings.push({
            label: "Canonical URL present",
            status: "pass",
            detail: 'A <link rel="canonical"> element is declared.',
            evidence: null,
            confidence: "high",
        });
    }
    const seoAdvTech = (0, deep_signals_1.extractDeepSignals)(html, null, null, finalUrl).seoAdvanced;
    if (seoAdvTech.hreflangCount > 0) {
        if (seoAdvTech.hreflangIssues.length > 0) {
            findings.push({
                label: `hreflang issues detected (${seoAdvTech.hreflangIssues.length})`,
                status: "warn",
                severity: "medium",
                detail: seoAdvTech.hreflangIssues.join("; ") + ".",
                evidence: seoAdvTech.hreflangIssues.join(" | "),
                confidence: "high",
            });
        }
        else {
            findings.push({
                label: `hreflang tags valid (${seoAdvTech.hreflangCount})`,
                status: "pass",
                detail: "International hreflang annotations use valid ISO-639-1 codes and absolute URLs.",
                evidence: `${seoAdvTech.hreflangCount} hreflang link(s)`,
                confidence: "high",
            });
        }
    }
    if (seoAdvTech.feedAutodiscoveryUrls.length > 0) {
        findings.push({
            label: "RSS/Atom feed autodiscovery present",
            status: "pass",
            detail: `Feed link declared: ${seoAdvTech.feedAutodiscoveryUrls.map((f) => f.url).join(", ")}.`,
            evidence: seoAdvTech.feedAutodiscoveryUrls[0].url,
            confidence: "high",
        });
    }
    if (htmlAnalysis.hasMetaRefreshRedirect) {
        findings.push({
            label: "Client-side meta refresh redirect used",
            status: "warn",
            severity: "medium",
            detail: 'Page uses <meta http-equiv="refresh" content="...;url=..."> instead of a server-side 301/302 redirect.',
            evidence: null,
            confidence: "high",
        });
    }
    if (!htmlAnalysis.hasViewport) {
        findings.push({
            label: "Missing viewport meta tag",
            status: "fail",
            severity: "high",
            detail: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> for mobile rendering.',
            evidence: null,
            confidence: "high",
        });
    }
    if (htmlAnalysis.readability.skippedNonLatin) {
        findings.push({
            label: "Readability check skipped (non-Latin script)",
            status: "pass",
            detail: htmlAnalysis.readability.label,
            evidence: "non-Latin script",
            confidence: "high",
        });
    }
    else if (htmlAnalysis.readability.fleschReadingEase !== null) {
        const scoreVal = htmlAnalysis.readability.fleschReadingEase;
        findings.push({
            label: `Readability score (${scoreVal}/100 Flesch)`,
            status: scoreVal < 30 ? "warn" : "pass",
            severity: "low",
            detail: htmlAnalysis.readability.label,
            evidence: `flesch=${scoreVal}`,
            confidence: "medium",
        });
    }
    const httpErrCount = crawlRes.pages.filter((p) => p.error !== null || (p.statusCode !== null && p.statusCode >= 400)).length;
    const thinCount = "thinPages" in crawlRes
        ? crawlRes.thinPages.length
        : crawlRes.pages.filter((p) => p.isThinContent).length;
    if (crawlRes.crawledCount > 1) {
        findings.push({
            label: `Crawled ${crawlRes.crawledCount} pages (${mode} mode)`,
            status: httpErrCount > 0 || crawlRes.duplicateTitles.length > 0 ? "warn" : "pass",
            severity: httpErrCount > 0 ? "medium" : "low",
            detail: `Crawled ${crawlRes.crawledCount} of ${crawlRes.discoveredCount} discovered URLs. Missing titles: ${"missingTitleCount" in crawlRes ? crawlRes.missingTitleCount : crawlRes.pages.filter((p) => !p.error && !p.title).length}, duplicate titles: ${crawlRes.duplicateTitles.length}, thin pages: ${thinCount}, HTTP errors: ${httpErrCount}.`,
            evidence: `crawled=${crawlRes.crawledCount}, mode=${mode}`,
            confidence: "high",
        });
    }
    for (const f of auxRes.findings) {
        auxFindings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: f.status === "fail" ? "high" : "low",
            detail: f.detail,
            evidence: null,
            confidence: "high",
            unverifiable: /timed out|unverifiable/i.test(f.detail),
        });
    }
    for (const f of brokenLinksRes.findings) {
        auxFindings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: f.status === "fail" ? "medium" : "low",
            detail: f.detail,
            evidence: `${brokenLinksRes.checkedCount} links checked`,
            confidence: "high",
        });
    }
    for (const f of imagesRes.findings) {
        auxFindings.push({
            label: f.label,
            status: normalizeFindingStatus(f.status),
            severity: f.status === "fail" ? "medium" : "low",
            detail: f.detail,
            evidence: `${imagesRes.checkedCount} images checked`,
            confidence: "high",
        });
    }
    if (robotsRes) {
        const parsed = (0, html_parse_1.evaluateRobotsTxt)(robotsRes, "AudityxeBot");
        if (parsed.blocksAllCrawlersForStar || parsed.blocksAllForBot) {
            auxFindings.push({
                label: "robots.txt blocks site crawlers from root /",
                status: "warn",
                severity: "medium",
                detail: "robots.txt contains Disallow: / without an overriding Allow: / — search and audit crawlers are blocked from crawling the site.",
                evidence: "/robots.txt",
                confidence: "high",
            });
        }
        else {
            auxFindings.push({
                label: "robots.txt present",
                status: "pass",
                detail: `Valid robots.txt fetched (${parsed.disallowRules.length} disallow rule(s), ${parsed.sitemaps.length} sitemap reference(s)).`,
                evidence: "/robots.txt",
                confidence: "high",
            });
        }
    }
    else {
        auxFindings.push({
            label: "No valid robots.txt found",
            status: "warn",
            severity: "low",
            detail: "No valid text /robots.txt file was found (missing or returned HTML).",
            evidence: "/robots.txt",
            confidence: "high",
        });
    }
    return {
        modules: [
            buildModule("seo", "SEO & Content Structure", "Indexability, metadata, headings, readability, and multi-page crawl health.", findings),
            buildModule("auxiliary-assets", "Links, Images & Technical Files", "Broken internal links, image health, favicon, source maps, security.txt, and robots.txt.", auxFindings),
        ],
        robotsTxt: robotsRes,
        auxiliary: auxRes.auxiliary,
    };
}
