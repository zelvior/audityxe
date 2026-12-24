import dns from "node:dns/promises";
import { extractApexDomain, isPlatformHostedSubdomain } from "./html-parse";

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
  cnamePointsToKnownService: string | null; // e.g. "GitHub Pages", "Heroku"
  cnameTargetResolves: boolean;
  /** True when the CNAME target DNS resolution itself timed out / errored (NOT confirmed NXDOMAIN). */
  cnameTargetLookupFailed: boolean;
  /** Why a dangling CNAME was flagged (DNS NXDOMAIN vs HTTP unclaimed-service fingerprint). */
  danglingReason: "nxdomain" | "http_unclaimed" | null;
  possibleDanglingCname: boolean;
  /** `true` = DNSSEC verified via DoH AD bit; `false` = DoH responded without AD; `null` = DoH lookup failed/timed out. */
  dnssecEnabled: boolean | null;
  dnssecLookupFailed: boolean;
  mxRecords: { exchange: string; priority: number }[];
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

const TAKEOVER_PATTERNS: { pattern: RegExp; service: string; httpUnclaimedPattern?: RegExp }[] = [
  { pattern: /\.github\.io$/i, service: "GitHub Pages", httpUnclaimedPattern: /There isn't a GitHub Pages site here/i },
  { pattern: /\.herokuapp\.com$/i, service: "Heroku", httpUnclaimedPattern: /no-such-app|No such app/i },
  { pattern: /\.herokudns\.com$/i, service: "Heroku DNS", httpUnclaimedPattern: /no-such-app|No such app/i },
  { pattern: /\.s3([.-][a-z0-9-]+)?\.amazonaws\.com$/i, service: "Amazon S3", httpUnclaimedPattern: /NoSuchBucket|The specified bucket does not exist/i },
  { pattern: /\.azurewebsites\.net$/i, service: "Azure App Service", httpUnclaimedPattern: /404 Web Site not found/i },
  { pattern: /\.cloudapp\.azure\.com$/i, service: "Azure Cloud Service" },
  { pattern: /\.blob\.core\.windows\.net$/i, service: "Azure Blob Storage", httpUnclaimedPattern: /BlobNotFound|The specified blob does not exist/i },
  { pattern: /\.azurefd\.net$/i, service: "Azure Front Door" },
  { pattern: /\.trafficmanager\.net$/i, service: "Azure Traffic Manager" },
  { pattern: /\.cloudfront\.net$/i, service: "AWS CloudFront", httpUnclaimedPattern: /Bad request.*CloudFront|The request could not be satisfied/i },
  { pattern: /\.elasticbeanstalk\.com$/i, service: "AWS Elastic Beanstalk" },
  { pattern: /\.fastly\.net$/i, service: "Fastly", httpUnclaimedPattern: /Fastly error: unknown domain/i },
  { pattern: /\.pantheonsite\.io$/i, service: "Pantheon" },
  { pattern: /\.wpengine\.com$/i, service: "WP Engine" },
  { pattern: /\.zendesk\.com$/i, service: "Zendesk", httpUnclaimedPattern: /Help Center Closed|this help center no longer exists/i },
  { pattern: /\.shopify\.com$/i, service: "Shopify", httpUnclaimedPattern: /Sorry, this shop is currently unavailable|Only one step left/i },
  { pattern: /\.surge\.sh$/i, service: "Surge.sh", httpUnclaimedPattern: /project not found/i },
  { pattern: /\.netlify\.app$/i, service: "Netlify", httpUnclaimedPattern: /Not Found - Request ID/i },
  { pattern: /\.vercel\.app$/i, service: "Vercel", httpUnclaimedPattern: /DEPLOYMENT_NOT_FOUND|The deployment could not be found/i },
  { pattern: /\.bitbucket\.io$/i, service: "Bitbucket Pages" },
  { pattern: /\.helpjuice\.com$/i, service: "Helpjuice" },
  { pattern: /\.helpscoutdocs\.com$/i, service: "Help Scout Docs", httpUnclaimedPattern: /No settings were found for this company/i },
  { pattern: /\.tumblr\.com$/i, service: "Tumblr", httpUnclaimedPattern: /Whatever you were looking for doesn't currently exist/i },
  { pattern: /\.unbouncepages\.com$/i, service: "Unbounce" },
  { pattern: /\.webflow\.io$/i, service: "Webflow", httpUnclaimedPattern: /The page you are looking for doesn't exist or has been moved/i },
  { pattern: /\.web\.app$|\.firebaseapp\.com$/i, service: "Firebase Hosting" },
  { pattern: /\.readme\.io$/i, service: "ReadMe.io", httpUnclaimedPattern: /Project doesnt exist|does not exist/i },
  { pattern: /\.cargocollective\.com$/i, service: "Cargo Collective" },
  { pattern: /\.strikingly\.com$/i, service: "Strikingly", httpUnclaimedPattern: /But if you're looking to build your own website/i },
  { pattern: /\.fly\.dev$/i, service: "Fly.io" },
  { pattern: /\.onrender\.com$/i, service: "Render" },
  { pattern: /\.wordpress\.com$/i, service: "WordPress.com" },
];

function isDnsConfirmedAbsentError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENODATA" || code === "ENOTFOUND";
}

/**
 * DNSSEC status via a DNS-over-HTTPS lookup with the DNSSEC OK (do) bit set.
 * Returns `true` (AD verified), `false` (DoH confirmed unsigned zone), or
 * `null` (DoH request failed / timed out — unverifiable, never conflated with `false`).
 */
async function checkDnssec(hostname: string, timeoutMs: number): Promise<boolean | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=DNSKEY&do=1`,
      { headers: { Accept: "application/dns-json" }, signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { Status?: number; AD?: boolean };
    if (typeof data?.AD === "boolean") return data.AD;
    if (typeof data?.Status === "number") return false;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function probeHttpUnclaimed(
  hostname: string,
  unclaimedPattern: RegExp,
  timeoutMs: number
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 4000));
  try {
    const res = await fetch(`https://${hostname}/`, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AudityxeBot/1.0; +https://audityxe.xyz)" },
    });
    if (res.status !== 404 && res.status !== 403) {
      res.body?.cancel().catch(() => {});
      return false;
    }
    const ct = res.headers.get("content-type") || "";
    if (!/text\/(html|plain)/i.test(ct)) {
      res.body?.cancel().catch(() => {});
      return false;
    }
    const text = (await res.text()).slice(0, 8000);
    return unclaimedPattern.test(text);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkDnsSecurity(hostname: string, timeoutMs = 6000): Promise<DnsSecurityInfo> {
  const cleanHost = hostname.toLowerCase().replace(/\.$/, "");
  const zoneDomain = extractApexDomain(cleanHost) || cleanHost;
  const isSubdomain = cleanHost !== zoneDomain;
  const isPlatformSubdomain = isPlatformHostedSubdomain(cleanHost);

  const empty: DnsSecurityInfo = {
    fetched: false,
    error: null,
    zoneDomain,
    isSubdomain,
    isPlatformSubdomain,
    hasCaaRecords: false,
    hasCaaIssuanceRestriction: false,
    caaIssuers: [],
    caaLookupFailed: true,
    cnameTarget: null,
    cnameChain: [],
    cnamePointsToKnownService: null,
    cnameTargetResolves: true,
    cnameTargetLookupFailed: false,
    danglingReason: null,
    possibleDanglingCname: false,
    dnssecEnabled: null,
    dnssecLookupFailed: true,
    mxRecords: [],
    mxLookupFailed: true,
    nsRecords: [],
    nsLookupFailed: true,
    hasSoaRecord: false,
    soaLookupFailed: true,
    nsProviderCount: 0,
    nsProviderDiversity: false,
  };

  const withTimeout = <T>(p: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("DNS lookup timed out")), timeoutMs);
    });
    return Promise.race<T>([p, timeout]).finally(() => clearTimeout(timer!));
  };

  try {
    let caaLookupFailed = false;
    let mxLookupFailed = false;
    let nsLookupFailed = false;
    let soaLookupFailed = false;

    // Query zone-level records (CAA, SOA, DNSSEC) against `zoneDomain` on subdomains
    // (since non-CNAME subdomains like api.github.com return ENODATA for NS/SOA/CAA/DNSSEC!).
    // For NS on a subdomain, try `cleanHost` first in case the subdomain is its own delegated zone,
    // falling back to `zoneDomain` on ENODATA/ENOTFOUND.
    const queryCaaDomain = zoneDomain;
    const queryMxDomain = zoneDomain;

    const [caaSettled, cnameSettled, dnssecEnabled, mxSettled, nsSettled, soaSettled] = await Promise.all([
      withTimeout(dns.resolveCaa(queryCaaDomain))
        .then((r) => ({ records: r, failed: false }))
        .catch((err) => ({ records: [] as { issue?: string; issuewild?: string; iodef?: string }[], failed: !isDnsConfirmedAbsentError(err) })),
      withTimeout(dns.resolveCname(cleanHost)).catch(() => [] as string[]),
      isPlatformSubdomain ? Promise.resolve(null) : checkDnssec(zoneDomain, timeoutMs),
      withTimeout(dns.resolveMx(queryMxDomain))
        .then((r) => ({ records: r, failed: false }))
        .catch((err) => ({ records: [] as { exchange: string; priority: number }[], failed: !isDnsConfirmedAbsentError(err) })),
      (async () => {
        try {
          const ownNs = await withTimeout(dns.resolveNs(cleanHost));
          if (ownNs.length > 0) return { records: ownNs, failed: false };
        } catch (err) {
          if (!isDnsConfirmedAbsentError(err)) {
            // On a subdomain, still try apex zoneDomain before declaring lookup failure.
            if (!isSubdomain) return { records: [] as string[], failed: true };
          }
        }
        if (isSubdomain) {
          try {
            const zoneNs = await withTimeout(dns.resolveNs(zoneDomain));
            return { records: zoneNs, failed: false };
          } catch (err) {
            return { records: [] as string[], failed: !isDnsConfirmedAbsentError(err) };
          }
        }
        return { records: [] as string[], failed: false };
      })(),
      (async () => {
        try {
          await withTimeout(dns.resolveSoa(cleanHost));
          return { hasSoa: true, failed: false };
        } catch (err) {
          if (isSubdomain && isDnsConfirmedAbsentError(err)) {
            try {
              await withTimeout(dns.resolveSoa(zoneDomain));
              return { hasSoa: true, failed: false };
            } catch (err2) {
              return { hasSoa: false, failed: !isDnsConfirmedAbsentError(err2) };
            }
          }
          return { hasSoa: false, failed: !isDnsConfirmedAbsentError(err) };
        }
      })(),
    ]);

    caaLookupFailed = caaSettled.failed;
    mxLookupFailed = mxSettled.failed;
    nsLookupFailed = nsSettled.failed;
    soaLookupFailed = soaSettled.failed;

    const hasCaaRecords = caaSettled.records.length > 0;
    const caaIssuers = caaSettled.records
      .map((r) => r.issue || r.issuewild || "")
      .map((v) => v.replace(/;.*/, "").trim())
      .filter(Boolean);
    const hasCaaIssuanceRestriction = caaIssuers.length > 0;

    // Follow CNAME chain up to 3 hops.
    const cnameChain: string[] = [];
    let currentTarget: string | null = cnameSettled[0] ? cnameSettled[0].replace(/\.$/, "") : null;
    const visitedTargets = new Set<string>([cleanHost]);
    while (currentTarget && cnameChain.length < 3 && !visitedTargets.has(currentTarget)) {
      visitedTargets.add(currentTarget);
      cnameChain.push(currentTarget);
      try {
        const next = await withTimeout(dns.resolveCname(currentTarget));
        currentTarget = next[0] ? next[0].replace(/\.$/, "") : null;
      } catch {
        break;
      }
    }

    const cnameTarget: string | null = cnameChain[0] || null;
    const finalCnameTarget = cnameChain[cnameChain.length - 1] || null;

    let matchedTakeover: (typeof TAKEOVER_PATTERNS)[number] | null = null;
    if (finalCnameTarget) {
      matchedTakeover = TAKEOVER_PATTERNS.find((t) => t.pattern.test(finalCnameTarget)) || null;
    }
    const cnamePointsToKnownService = matchedTakeover?.service || null;

    let cnameTargetResolves = true;
    let cnameTargetLookupFailed = false;
    let possibleDanglingCname = false;
    let danglingReason: "nxdomain" | "http_unclaimed" | null = null;

    if (finalCnameTarget) {
      try {
        await withTimeout(dns.resolve4(finalCnameTarget)).catch(() => withTimeout(dns.resolve6(finalCnameTarget)));
        cnameTargetResolves = true;
      } catch (err) {
        if (isDnsConfirmedAbsentError(err)) {
          cnameTargetResolves = false;
          if (cnamePointsToKnownService) {
            possibleDanglingCname = true;
            danglingReason = "nxdomain";
          }
        } else {
          // DNS timeout / SERVFAIL on target — unverifiable, NEVER flag critical takeover!
          cnameTargetLookupFailed = true;
          cnameTargetResolves = true;
        }
      }

      // HTTP-level unclaimed-service takeover check: many platforms (GitHub Pages,
      // Heroku, Netlify, Vercel, Fastly) still resolve in DNS on shared IPs and
      // signal unclaimed ownership via a 404 body fingerprint.
      if (!possibleDanglingCname && !cnameTargetLookupFailed && matchedTakeover?.httpUnclaimedPattern) {
        const unclaimedHttp = await probeHttpUnclaimed(cleanHost, matchedTakeover.httpUnclaimedPattern, timeoutMs);
        if (unclaimedHttp) {
          possibleDanglingCname = true;
          danglingReason = "http_unclaimed";
        }
      }
    }

    const nsRecords = nsSettled.records;
    const providerDomains = new Set(
      nsRecords.map((ns) => {
        const parts = ns.replace(/\.$/, "").split(".");
        return parts.slice(-2).join(".").toLowerCase();
      })
    );

    return {
      fetched: true,
      error: null,
      zoneDomain,
      isSubdomain,
      isPlatformSubdomain,
      hasCaaRecords,
      hasCaaIssuanceRestriction,
      caaIssuers,
      caaLookupFailed,
      cnameTarget,
      cnameChain,
      cnamePointsToKnownService,
      cnameTargetResolves,
      cnameTargetLookupFailed,
      danglingReason,
      possibleDanglingCname,
      dnssecEnabled,
      dnssecLookupFailed: dnssecEnabled === null && !isPlatformSubdomain,
      mxRecords: mxSettled.records,
      mxLookupFailed,
      nsRecords,
      nsLookupFailed,
      hasSoaRecord: soaSettled.hasSoa,
      soaLookupFailed,
      nsProviderCount: providerDomains.size,
      nsProviderDiversity: providerDomains.size > 1,
    };
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : "DNS lookup failed." };
  }
}
