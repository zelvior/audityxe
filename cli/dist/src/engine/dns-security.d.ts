export interface DnsSecurityInfo {
    fetched: boolean;
    error: string | null;
    /** The zone/apex domain used for zone-level checks (equals hostname for apex domains). */
    zoneDomain: string;
    /** True when audited hostname is a subdomain of zoneDomain. */
    isSubdomain: boolean;
    /** True when hostname is hosted on a shared multi-tenant platform (e.g. *.vercel.app, *.github.io). */
    isPlatformSubdomain: boolean;
    hasCaaRecords: boolean;
    /** True when a CAA record restricts certificate issuance (`issue` or `issuewild`), not just `iodef`. */
    hasCaaIssuanceRestriction: boolean;
    caaIssuers: string[];
    caaLookupFailed: boolean;
    cnameTarget: string | null;
    cnameChain: string[];
    cnamePointsToKnownService: string | null;
    cnameTargetResolves: boolean;
    /** True when the CNAME target DNS resolution itself timed out / errored (NOT confirmed NXDOMAIN). */
    cnameTargetLookupFailed: boolean;
    /** Why a dangling CNAME was flagged (DNS NXDOMAIN vs HTTP unclaimed-service fingerprint). */
    danglingReason: "nxdomain" | "http_unclaimed" | null;
    possibleDanglingCname: boolean;
    /** `true` = DNSSEC verified via DoH AD bit; `false` = DoH responded without AD; `null` = DoH lookup failed/timed out. */
    dnssecEnabled: boolean | null;
    dnssecLookupFailed: boolean;
    mxRecords: {
        exchange: string;
        priority: number;
    }[];
    mxLookupFailed: boolean;
    nsRecords: string[];
    nsLookupFailed: boolean;
    hasSoaRecord: boolean;
    soaLookupFailed: boolean;
    /** Number of distinct root DNS provider domains across NS records. */
    nsProviderCount: number;
    nsProviderDiversity: boolean;
}
export type DnsSecurityResult = DnsSecurityInfo;
export declare function checkDnsSecurity(hostname: string, timeoutMs?: number): Promise<DnsSecurityInfo>;
