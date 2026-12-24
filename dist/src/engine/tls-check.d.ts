export interface TlsCertInfo {
    fetched: boolean;
    error: string | null;
    protocol: string | null;
    cipherName: string | null;
    subjectCN: string | null;
    issuerCN: string | null;
    issuerOrg: string | null;
    validFrom: string | null;
    validTo: string | null;
    daysUntilExpiry: number | null;
    isExpired: boolean;
    /** True when certificate's NotBefore is in the future (not yet valid). */
    isNotYetValid: boolean;
    isSelfSigned: boolean;
    hostnameMatches: boolean;
    sanCount: number;
    altNames: string[];
    isWeakProtocol: boolean;
    isWeakCipher: boolean;
    /** True when Node's TLS verifier confirmed certificate chain + CA trust + validity. */
    isAuthorized: boolean;
    authorizationError: string | null;
    /** True when server accepted a legacy TLS 1.0/1.1 downgrade handshake; null if probe wasn't completed. */
    acceptsLegacyTls: boolean | null;
    keyBits: number | null;
    keyType: string | null;
}
export declare function isWeakCipherSuite(cipherName: string | null): boolean;
/**
 * Evaluates public key strength according to the key algorithm — fixes the
 * false positive where ECDSA P-256 (256-bit, equivalent to 3072-bit RSA) and
 * Ed25519 (128-bit security level) were flagged as "< 2048-bit RSA-equivalent".
 */
export declare function isStrongPublicKey(keyType: string | null, keyBits: number | null): boolean | null;
export interface RawCertInput {
    hostname: string;
    protocol: string | null;
    cipherName: string | null;
    authorized: boolean;
    authorizationError: string | null;
    subjectCN: string | null;
    issuerCN: string | null;
    issuerOrg: string | null;
    validFrom: string | null;
    validTo: string | null;
    altNamesRaw: string | null;
    keyBits: number | null;
    keyType: string | null;
    isSelfSignedExact?: boolean;
    nowMs?: number;
}
/**
 * Pure, deterministic certificate evaluator (exported for unit testing).
 */
export declare function evaluateTlsCertificate(input: RawCertInput): TlsCertInfo;
/** Bounded probe checking whether the server still accepts TLS 1.0 or TLS 1.1 handshakes. */
export declare function probeLegacyTls(hostname: string, timeoutMs?: number): Promise<boolean | null>;
export declare function checkTlsCertificate(hostname: string, timeoutMs?: number): Promise<TlsCertInfo>;
