export interface EmailAuthInfo {
    fetched: boolean;
    error: string | null;
    /** The domain queried for organizational email policy (apex domain, e.g. example.com). */
    checkedDomain: string;
    isSubdomain: boolean;
    isPlatformSubdomain: boolean;
    /** True when the base TXT lookup itself timed out / errored (not confirmed ENODATA). */
    txtLookupFailed: boolean;
    dmarcLookupFailed: boolean;
    dkimLookupFailed: boolean;
    hasSpf: boolean;
    spfRecord: string | null;
    /** Number of distinct `v=spf1` TXT records found (>1 is an RFC 7208 PermError). */
    spfRecordCount: number;
    /** True for `+all` (dangerous) or missing `all`; `~all` is tracked via `spfQualifier`. */
    spfIsPermissive: boolean;
    spfQualifier: "-all" | "~all" | "?all" | "+all" | "none" | null;
    /** Count of DNS-lookup-consuming mechanisms (recursively across `include:` and `redirect=`),
     * excluding IP-literal mechanisms like `a:192.0.2.1` / `mx:192.0.2.1` per RFC 7208 §4.6.4. */
    spfLookupCount: number;
    spfExceedsLookupLimit: boolean;
    hasDmarc: boolean;
    dmarcRecord: string | null;
    dmarcRecordCount: number;
    dmarcPolicy: "none" | "quarantine" | "reject" | null;
    /** Parsed `pct=` tag (default 100 per RFC 7489 when omitted); 0 means policy applies to no mail. */
    dmarcPolicyPct: number | null;
    dkimSelectorsChecked: string[];
    hasDkimOnAnyCommonSelector: boolean;
    /** Selector where a valid, non-revoked DKIM key was found, if any. */
    dkimFoundSelector: string | null;
    /** True when a DKIM record was found on a checked selector, but its public key is revoked (`p=;`). */
    hasRevokedDkimRecord: boolean;
}
export declare const COMMON_DKIM_SELECTORS: string[];
/**
 * Extracts SPF tokens from a single `v=spf1` record and returns the count of
 * DNS-lookup-consuming mechanisms + any `include:`/`redirect=` targets to follow.
 * Per RFC 7208 §4.6.4, `a:1.2.3.4` and `mx:192.0.2.1` (IPv4/IPv6 literal values)
 * consume ZERO DNS lookups.
 */
export declare function parseSpfTokens(spf: string): {
    lookupCount: number;
    includeTargets: string[];
    redirectTarget: string | null;
    qualifier: "-all" | "~all" | "?all" | "+all" | "none";
};
/**
 * Properly parses a DMARC TXT record per RFC 7489 §6.3 using semicolon-delimited
 * exact tag names — fixes the FN where `rua=mailto:dmarc-p=reject@example.com; p=none`
 * falsely matched `p=reject`!
 */
export declare function parseDmarcRecord(record: string): {
    policy: "none" | "quarantine" | "reject" | null;
    pct: number | null;
};
/**
 * Validates a DKIM TXT record per RFC 6376 §3.6.1:
 * - `v=DKIM1` is optional.
 * - A valid public key has a non-empty `p=` base64 value (e.g. `k=rsa; p=MIIBIjAN...`).
 * - A revoked key has `p=;` or `p=` (empty value).
 */
export declare function classifyDkimRecord(record: string): "valid" | "revoked" | "invalid";
export declare function checkEmailAuthDns(hostname: string, timeoutMs?: number): Promise<EmailAuthInfo>;
