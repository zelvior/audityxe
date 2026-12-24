"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isWeakCipherSuite = isWeakCipherSuite;
exports.isStrongPublicKey = isStrongPublicKey;
exports.evaluateTlsCertificate = evaluateTlsCertificate;
exports.probeLegacyTls = probeLegacyTls;
exports.checkTlsCertificate = checkTlsCertificate;
const node_tls_1 = __importDefault(require("node:tls"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const WEAK_PROTOCOLS = new Set(["TLSv1", "TLSv1.1", "SSLv3", "SSLv2"]);
const WEAK_CIPHER_PATTERNS = /\b(?:RC4|3DES|DES|NULL|EXPORT|anon|ADH|AECDH|RC2|IDEA|SEED)\b|MD5\b/i;
function isWeakCipherSuite(cipherName) {
    if (!cipherName)
        return false;
    return WEAK_CIPHER_PATTERNS.test(cipherName);
}
/**
 * Evaluates public key strength according to the key algorithm — fixes the
 * false positive where ECDSA P-256 (256-bit, equivalent to 3072-bit RSA) and
 * Ed25519 (128-bit security level) were flagged as "< 2048-bit RSA-equivalent".
 */
function isStrongPublicKey(keyType, keyBits) {
    if (!keyBits && !keyType)
        return null;
    const kt = (keyType || "").toLowerCase();
    if (kt.includes("ed25519") || kt.includes("ed448") || kt.includes("eddsa"))
        return true;
    if (kt.includes("ec") || kt.includes("ecdsa") || kt.includes("prime256") || kt.includes("secp")) {
        // ECDSA P-256 (256 bits), P-384 (384 bits), P-521 (521 bits) are all strong
        // (P-256 ≈ RSA-3072 security level). Weak only below 224 bits (e.g. P-192).
        return keyBits === null ? true : keyBits >= 224;
    }
    if (kt.includes("rsa")) {
        return keyBits === null ? true : keyBits >= 2048;
    }
    if (kt.includes("dsa")) {
        return keyBits === null ? true : keyBits >= 2048;
    }
    // Unknown key type: only warn if clearly below 2048 and not an elliptic/Ed curve
    return keyBits === null ? null : keyBits >= 2048;
}
/**
 * Pure, deterministic certificate evaluator (exported for unit testing).
 */
function evaluateTlsCertificate(input) {
    const now = input.nowMs ?? Date.now();
    const cleanHost = input.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
    const validFromMs = input.validFrom ? Date.parse(input.validFrom) : null;
    const validToMs = input.validTo ? Date.parse(input.validTo) : null;
    const daysUntilExpiry = validToMs !== null && Number.isFinite(validToMs) ? Math.round((validToMs - now) / 86400000) : null;
    const isExpired = validToMs !== null && Number.isFinite(validToMs) ? validToMs < now : false;
    const isNotYetValid = validFromMs !== null && Number.isFinite(validFromMs) ? validFromMs > now : false;
    const rawSanStr = input.altNamesRaw || "";
    const altNames = rawSanStr
        .split(",")
        .map((s) => s.trim())
        .map((s) => s.replace(/^DNS:/i, "").replace(/^IP Address:/i, ""))
        .filter(Boolean);
    // Per RFC 2818 and modern browsers (Chrome/Firefox/Safari):
    // - If SANs are present, ONLY SANs are checked (subject CN is ignored).
    // - If no SANs are present, legacy CN-only certificates are rejected by modern browsers.
    const hostnameMatches = altNames.length > 0
        ? altNames.some((n) => matchesHostname(n, cleanHost))
        : false;
    const subjectCN = input.subjectCN?.trim() || null;
    const issuerCN = input.issuerCN?.trim() || null;
    const issuerOrg = input.issuerOrg?.trim() || null;
    // Avoid false-positive self-signed detection on legitimate CA-signed certs
    // where subject CN happens to equal issuer CN.
    const authErr = (input.authorizationError || "").toUpperCase();
    const isSelfSigned = input.isSelfSignedExact === true ||
        /DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT/i.test(authErr) ||
        (!input.authorized &&
            authErr === "" &&
            !!subjectCN &&
            !!issuerCN &&
            subjectCN.toLowerCase() === issuerCN.toLowerCase() &&
            (!issuerOrg || issuerOrg.toLowerCase() === subjectCN.toLowerCase()));
    return {
        fetched: true,
        error: null,
        protocol: input.protocol || null,
        cipherName: input.cipherName || null,
        subjectCN,
        issuerCN,
        issuerOrg,
        validFrom: input.validFrom,
        validTo: input.validTo,
        daysUntilExpiry,
        isExpired,
        isNotYetValid,
        isSelfSigned,
        hostnameMatches,
        sanCount: altNames.length,
        altNames,
        isWeakProtocol: input.protocol ? WEAK_PROTOCOLS.has(input.protocol) : false,
        isWeakCipher: isWeakCipherSuite(input.cipherName),
        isAuthorized: input.authorized,
        authorizationError: input.authorizationError,
        acceptsLegacyTls: null,
        keyBits: input.keyBits,
        keyType: input.keyType,
    };
}
function matchesHostname(pattern, hostname) {
    const p = pattern.toLowerCase().replace(/\.$/, "");
    const h = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
    // IP literal SAN match (IPv4 or IPv6)
    if (h === p)
        return true;
    // Normalize IPv6 SANs if bracketed or uncompressed
    if (h.includes(":") && p.includes(":")) {
        if (h.replace(/^0+/, "") === p.replace(/^0+/, ""))
            return true;
    }
    if (p.startsWith("*.") && !h.includes(":") && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) {
        const suffix = p.slice(1); // ".example.com"
        return h.endsWith(suffix) && h.split(".").length === p.split(".").length;
    }
    return false;
}
function extractKeyInfo(cert) {
    const rawCert = cert;
    if (rawCert.asymmetricKeyType) {
        const kt = rawCert.asymmetricKeyType.toUpperCase();
        let bits = rawCert.bits ?? null;
        if (bits === null && rawCert.nistCurve) {
            if (/256/i.test(rawCert.nistCurve))
                bits = 256;
            else if (/384/i.test(rawCert.nistCurve))
                bits = 384;
            else if (/521/i.test(rawCert.nistCurve))
                bits = 521;
        }
        return { keyType: kt, keyBits: bits };
    }
    if (rawCert.nistCurve) {
        let bits = rawCert.bits ?? null;
        if (bits === null) {
            if (/256/i.test(rawCert.nistCurve))
                bits = 256;
            else if (/384/i.test(rawCert.nistCurve))
                bits = 384;
            else if (/521/i.test(rawCert.nistCurve))
                bits = 521;
        }
        return { keyType: `ECDSA (${rawCert.nistCurve})`, keyBits: bits };
    }
    if (rawCert.raw && Buffer.isBuffer(rawCert.raw)) {
        try {
            const x509 = new node_crypto_1.default.X509Certificate(rawCert.raw);
            const keyObj = x509.publicKey;
            const details = keyObj.asymmetricKeyDetails;
            const kt = (keyObj.asymmetricKeyType || "").toUpperCase() || null;
            let bits = details?.modulusLength ?? rawCert.bits ?? null;
            if (details?.namedCurve) {
                if (bits === null) {
                    if (/256/i.test(details.namedCurve))
                        bits = 256;
                    else if (/384/i.test(details.namedCurve))
                        bits = 384;
                    else if (/521/i.test(details.namedCurve))
                        bits = 521;
                }
                return { keyType: kt === "EC" ? `ECDSA (${details.namedCurve})` : kt, keyBits: bits };
            }
            return { keyType: kt, keyBits: bits };
        }
        catch {
            /* fallback below */
        }
    }
    return { keyType: null, keyBits: rawCert.bits ?? null };
}
function firstStr(v) {
    if (!v)
        return null;
    return Array.isArray(v) ? v[0] || null : v;
}
/** Bounded probe checking whether the server still accepts TLS 1.0 or TLS 1.1 handshakes. */
function probeLegacyTls(hostname, timeoutMs = 2500) {
    return new Promise((resolve) => {
        let settled = false;
        let socket = null;
        const finish = (val) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            try {
                socket?.destroy();
            }
            catch {
                /* ignore */
            }
            resolve(val);
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        try {
            socket = node_tls_1.default.connect({
                host: hostname,
                port: 443,
                servername: hostname,
                minVersion: "TLSv1",
                maxVersion: "TLSv1.1",
                rejectUnauthorized: false,
                timeout: timeoutMs,
            }, () => {
                const proto = socket?.getProtocol();
                finish(proto === "TLSv1" || proto === "TLSv1.1");
            });
            socket.on("error", (err) => {
                // Explicit protocol/cipher rejection means legacy TLS is properly disabled.
                if (err.code === "ERR_SSL_UNSUPPORTED_PROTOCOL" || err.code === "ECONNRESET" || /protocol|version|cipher|handshake/i.test(err.message)) {
                    finish(false);
                }
                else {
                    finish(null);
                }
            });
        }
        catch {
            finish(null);
        }
    });
}
function checkTlsCertificate(hostname, timeoutMs = 8000) {
    return new Promise((resolve) => {
        const empty = {
            fetched: false,
            error: null,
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
        let settled = false;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            try {
                socket.destroy();
            }
            catch {
                /* ignore */
            }
            resolve(result);
        };
        const timer = setTimeout(() => finish({ ...empty, error: "TLS handshake timed out." }), timeoutMs);
        let socket;
        try {
            socket = node_tls_1.default.connect({
                host: hostname,
                port: 443,
                servername: hostname,
                rejectUnauthorized: false, // we inspect validity, chain trust (socket.authorized), and dates ourselves
                timeout: timeoutMs,
            }, () => {
                try {
                    const cert = socket.getPeerCertificate(true);
                    if (!cert || Object.keys(cert).length === 0) {
                        finish({ ...empty, error: "No certificate presented by server." });
                        return;
                    }
                    const subjectCN = firstStr(cert.subject?.CN);
                    const issuerCN = firstStr(cert.issuer?.CN);
                    const issuerOrg = firstStr(cert.issuer?.O);
                    const { keyType, keyBits } = extractKeyInfo(cert);
                    // Authoritative self-signed detection: issuerCertificate is itself or shares fingerprint256.
                    const isSelfSignedExact = cert.issuerCertificate === cert ||
                        (!!cert.fingerprint256 && cert.fingerprint256 === cert.issuerCertificate?.fingerprint256);
                    const baseInfo = evaluateTlsCertificate({
                        hostname,
                        protocol: socket.getProtocol() || null,
                        cipherName: socket.getCipher()?.name || null,
                        authorized: socket.authorized,
                        authorizationError: socket.authorizationError ? String(socket.authorizationError) : null,
                        subjectCN,
                        issuerCN,
                        issuerOrg,
                        validFrom: cert.valid_from ? new Date(cert.valid_from).toISOString() : null,
                        validTo: cert.valid_to ? new Date(cert.valid_to).toISOString() : null,
                        altNamesRaw: cert.subjectaltname || null,
                        keyBits,
                        keyType,
                        isSelfSignedExact,
                    });
                    // Run the bounded legacy TLS 1.0/1.1 downgrade check before resolving
                    // (capped at 2.5s so it never stalls the audit).
                    void probeLegacyTls(hostname, Math.min(2500, timeoutMs)).then((acceptsLegacyTls) => {
                        finish({ ...baseInfo, acceptsLegacyTls });
                    });
                }
                catch (err) {
                    finish({ ...empty, error: err instanceof Error ? err.message : "Certificate inspection failed." });
                }
            });
        }
        catch (err) {
            finish({ ...empty, error: err instanceof Error ? err.message : "Could not open TLS connection." });
            return;
        }
        socket.on("error", (err) => {
            finish({ ...empty, error: err instanceof Error ? err.message : "TLS connection error." });
        });
    });
}
