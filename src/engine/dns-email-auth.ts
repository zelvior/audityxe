import dns from "node:dns/promises";
import { extractApexDomain, isPlatformHostedSubdomain } from "./html-parse";
import { validateBimiSvg } from "./bimi-svg";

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
  /** RFC 7505 Null MX (`0 .`) declared — domain explicitly does not receive email. */
  hasNullMx: boolean;
  mxRecords: { exchange: string; priority: number }[];
  mxLookupFailed: boolean;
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
  /** True when `rua`/`ruf` tags (if present) use valid RFC 7489 `mailto:` syntax; null if no rua/ruf present. */
  dmarcRuaSyntaxValid: boolean | null;
  dmarcRuaError: string | null;
  dkimSelectorsChecked: string[];
  hasDkimOnAnyCommonSelector: boolean;
  /** Selector where a valid, non-revoked DKIM key was found, if any. */
  dkimFoundSelector: string | null;
  /** True when a DKIM record was found on a checked selector, but its public key is revoked (`p=;`). */
  hasRevokedDkimRecord: boolean;
  /** RFC 8461 MTA-STS (`_mta-sts.<domain>` TXT + `/.well-known/mta-sts.txt`). */
  hasMtaStsDns: boolean;
  mtaStsId: string | null;
  mtaStsMode: "enforce" | "testing" | "none" | null;
  mtaStsTxtValid: boolean | null;
  mtaStsLookupFailed: boolean;
  /** RFC 8460 SMTP TLS Reporting (`_smtp._tls.<domain>` TXT). */
  hasTlsRpt: boolean;
  tlsRptRua: string | null;
  tlsRptSyntaxValid: boolean | null;
  tlsRptLookupFailed: boolean;
  /** BIMI (`default._bimi.<domain>` TXT + optional live SVG Tiny PS validation). */
  hasBimi: boolean;
  bimiRecord: string | null;
  bimiSvgUrl: string | null;
  bimiVmcUrl: string | null;
  bimiSvgAccessible: boolean | null;
  bimiSvgValid: boolean | null;
  bimiSvgErrors: string[];
  bimiLookupFailed: boolean;
}

export const COMMON_DKIM_SELECTORS = [
  "default", "google", "selector1", "selector2", "k1", "k2", "s1", "s2", "mail",
  "dkim", "s1024", "s2048", "mailgun", "smtp", "mandrill", "sendgrid",
  "20230601", "resend", "protonmail", "protonmail2", "protonmail3",
];

function isDnsConfirmedAbsentError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENODATA" || code === "ENOTFOUND";
}

/**
 * Extracts SPF tokens from a single `v=spf1` record and returns the count of
 * DNS-lookup-consuming mechanisms + any `include:`/`redirect=` targets to follow.
 * Per RFC 7208 §4.6.4, `a:1.2.3.4` and `mx:192.0.2.1` (IPv4/IPv6 literal values)
 * consume ZERO DNS lookups.
 */
export function parseSpfTokens(spf: string): {
  lookupCount: number;
  includeTargets: string[];
  redirectTarget: string | null;
  qualifier: "-all" | "~all" | "?all" | "+all" | "none";
} {
  const tokens = spf.trim().split(/\s+/).slice(1); // skip "v=spf1"
  let lookupCount = 0;
  const includeTargets: string[] = [];
  let redirectTarget: string | null = null;
  let qualifier: "-all" | "~all" | "?all" | "+all" | "none" = "none";

  const isIpLiteral = (val: string) => /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(val) || /^[0-9a-f:]+(?:\/\d+)?$/i.test(val);

  for (const rawToken of tokens) {
    const t = rawToken.toLowerCase();
    const withoutQualifier = t.replace(/^[+\-~?]/, "");

    if (withoutQualifier === "all") {
      if (t.startsWith("-")) qualifier = "-all";
      else if (t.startsWith("~")) qualifier = "~all";
      else if (t.startsWith("?")) qualifier = "?all";
      else qualifier = "+all"; // bare "all" or "+all" both mean Pass!
      continue;
    }

    if (/^include:/.test(withoutQualifier)) {
      lookupCount++;
      const target = withoutQualifier.slice("include:".length).trim();
      if (target) includeTargets.push(target);
    } else if (/^redirect=/.test(withoutQualifier)) {
      lookupCount++;
      const target = withoutQualifier.slice("redirect=".length).trim();
      if (target) redirectTarget = target;
    } else if (withoutQualifier === "a" || withoutQualifier === "mx" || withoutQualifier === "ptr") {
      lookupCount++;
    } else if (/^a:/.test(withoutQualifier) || /^mx:/.test(withoutQualifier)) {
      const arg = withoutQualifier.slice(2);
      // RFC 7208 §4.6.4: a/mx with an IP literal domain-spec costs 0 DNS lookups!
      if (!isIpLiteral(arg)) lookupCount++;
    } else if (/^(?:ptr:|exists:)/.test(withoutQualifier)) {
      lookupCount++;
    }
  }

  return { lookupCount, includeTargets, redirectTarget, qualifier };
}

export interface ParsedDmarcRecord {
  policy: "none" | "quarantine" | "reject" | null;
  pct: number | null;
  ruaRaw: string | null;
  rufRaw: string | null;
  ruaSyntaxValid: boolean | null;
  ruaError: string | null;
}

/**
 * Properly parses a DMARC TXT record per RFC 7489 §6.3 using semicolon-delimited
 * exact tag names — fixes the FN where `rua=mailto:dmarc-p=reject@example.com; p=none`
 * falsely matched `p=reject`! Also validates `rua`/`ruf` `mailto:` syntax.
 */
export function parseDmarcRecord(record: string): ParsedDmarcRecord {
  let policy: "none" | "quarantine" | "reject" | null = null;
  let pct: number | null = null;
  let ruaRaw: string | null = null;
  let rufRaw: string | null = null;

  for (const part of record.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    const val = trimmed.slice(eq + 1).trim();

    if (key === "p") {
      const firstTok = val.toLowerCase().split(/\s+/)[0];
      if (firstTok === "none" || firstTok === "quarantine" || firstTok === "reject") {
        policy = firstTok;
      }
    } else if (key === "pct") {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
        pct = parsed;
      }
    } else if (key === "rua" && val) {
      ruaRaw = val;
    } else if (key === "ruf" && val) {
      rufRaw = val;
    }
  }

  let ruaSyntaxValid: boolean | null = null;
  let ruaError: string | null = null;
  const reportingVal = ruaRaw || rufRaw;
  if (reportingVal) {
    const entries = reportingVal.split(",").map((s) => s.trim()).filter(Boolean);
    const validMailtoRe = /^mailto:[^@\s]+@[^@\s]+\.[a-z]{2,}(?:!\d+[kmgt]?)?$/i;
    const invalid = entries.filter((e) => !validMailtoRe.test(e));
    if (invalid.length > 0) {
      ruaSyntaxValid = false;
      ruaError = `Invalid DMARC reporting URI(s): ${invalid.join(", ")} (RFC 7489 requires mailto:user@domain).`;
    } else {
      ruaSyntaxValid = true;
    }
  }

  return { policy, pct, ruaRaw, rufRaw, ruaSyntaxValid, ruaError };
}

/**
 * Validates a DKIM TXT record per RFC 6376 §3.6.1:
 * - `v=DKIM1` is optional.
 * - A valid public key has a non-empty `p=` base64 value (e.g. `k=rsa; p=MIIBIjAN...`).
 * - A revoked key has `p=;` or `p=` (empty value).
 */
export function classifyDkimRecord(record: string): "valid" | "revoked" | "invalid" {
  let hasDkimVersion = false;
  let hasKeyTag = false;
  let keyValue = "";

  for (const part of record.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    const val = trimmed.slice(eq + 1).trim();
    if (key === "v" && val.toLowerCase() === "dkim1") hasDkimVersion = true;
    if (key === "p") {
      hasKeyTag = true;
      keyValue = val.replace(/\s+/g, "");
    }
  }

  if (!hasKeyTag) return "invalid";
  if (keyValue.length === 0) return "revoked";
  if (/^[A-Za-z0-9+/=]+$/.test(keyValue) && (keyValue.length >= 20 || hasDkimVersion)) {
    return "valid";
  }
  return "invalid";
}

/** Parses RFC 8461 `_mta-sts.<domain>` TXT record (`v=STSv1; id=...`). */
export function parseMtaStsDnsRecord(records: string[]): { found: boolean; id: string | null; valid: boolean } {
  for (const raw of records) {
    if (!/^v=sts v1\b/i.test(raw.trim()) && !/^v=stsv1\b/i.test(raw.trim())) continue;
    let id: string | null = null;
    for (const part of raw.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim().toLowerCase();
      const v = part.slice(eq + 1).trim();
      if (k === "id" && v) id = v;
    }
    return { found: true, id, valid: !!id };
  }
  return { found: false, id: null, valid: false };
}

/** Parses RFC 8461 `/.well-known/mta-sts.txt` policy text. */
export function parseMtaStsPolicyText(text: string): {
  valid: boolean;
  mode: "enforce" | "testing" | "none" | null;
} {
  let hasVersion = false;
  let mode: "enforce" | "testing" | "none" | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const eq = line.indexOf(":");
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim().toLowerCase();
    const v = line.slice(eq + 1).trim().toLowerCase();
    if (k === "version" && v === "stsv1") hasVersion = true;
    if (k === "mode" && (v === "enforce" || v === "testing" || v === "none")) mode = v;
  }
  return { valid: hasVersion && mode !== null, mode };
}

/** Parses RFC 8460 `_smtp._tls.<domain>` TXT record (`v=TLSRPTv1; rua=...`). */
export function parseTlsRptRecord(records: string[]): {
  found: boolean;
  rua: string | null;
  valid: boolean;
} {
  for (const raw of records) {
    if (!/^v=tlsrptv1\b/i.test(raw.trim())) continue;
    let rua: string | null = null;
    for (const part of raw.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim().toLowerCase();
      const v = part.slice(eq + 1).trim();
      if (k === "rua" && v) rua = v;
    }
    const valid = !!rua && rua.split(",").every((u) => /^(?:mailto:[^@\s]+@[^@\s]+\.[a-z]{2,}|https:\/\/\S+)$/i.test(u.trim()));
    return { found: true, rua, valid };
  }
  return { found: false, rua: null, valid: false };
}

/** Parses BIMI `default._bimi.<domain>` TXT record (`v=BIMI1; l=https://...svg; a=...`). */
export function parseBimiRecord(records: string[]): {
  found: boolean;
  raw: string | null;
  svgUrl: string | null;
  vmcUrl: string | null;
} {
  for (const raw of records) {
    if (!/^v=bimi1\b/i.test(raw.trim())) continue;
    let svgUrl: string | null = null;
    let vmcUrl: string | null = null;
    for (const part of raw.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim().toLowerCase();
      const v = part.slice(eq + 1).trim();
      if (k === "l" && /^https:\/\//i.test(v)) svgUrl = v;
      if (k === "a" && /^https:\/\//i.test(v)) vmcUrl = v;
    }
    return { found: true, raw: raw.trim(), svgUrl, vmcUrl };
  }
  return { found: false, raw: null, svgUrl: null, vmcUrl: null };
}

/**
 * Detects RFC 7505 Null MX (`0 .`) and standard MX records.
 */
export function classifyMxRecords(mx: { exchange: string; priority: number }[]): {
  hasNullMx: boolean;
  hasRealMx: boolean;
} {
  if (mx.length === 0) return { hasNullMx: false, hasRealMx: false };
  const hasNullMx = mx.some((r) => (r.exchange === "." || r.exchange === "") && r.priority === 0);
  const hasRealMx = mx.some((r) => r.exchange && r.exchange !== ".");
  return { hasNullMx: hasNullMx && !hasRealMx, hasRealMx };
}

/**
 * Recursively counts SPF DNS-lookup mechanisms across nested `include:` and
 * `redirect=` chains per RFC 7208 §4.6.4, with cycle detection and DNS cache.
 */
async function countSpfLookupsRecursive(
  domain: string,
  txtLookup: (host: string) => Promise<string[][]>,
  visited: Set<string>,
  depth: number
): Promise<number> {
  if (depth > 10 || visited.has(domain.toLowerCase())) return 0;
  visited.add(domain.toLowerCase());

  let records: string[][];
  try {
    records = await txtLookup(domain);
  } catch {
    return 0;
  }
  const spf = records.map((p) => p.join("")).find((r) => /^v=spf1(?:\s|$)/i.test(r.trim()));
  if (!spf) return 0;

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

async function fetchMtaStsPolicy(domain: string, timeoutMs: number): Promise<{
  checked: boolean;
  valid: boolean | null;
  mode: "enforce" | "testing" | "none" | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 3500));
  try {
    const res = await fetch(`https://mta-sts.${domain}/.well-known/mta-sts.txt`, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AudityxeBot/1.0; +https://audityxe.xyz)" },
    });
    if (!res.ok) return { checked: true, valid: false, mode: null };
    const text = (await res.text().catch(() => "")).slice(0, 4096);
    if (/<html[\s>]|<!doctype html/i.test(text)) return { checked: true, valid: false, mode: null };
    const parsed = parseMtaStsPolicyText(text);
    return { checked: true, valid: parsed.valid, mode: parsed.mode };
  } catch {
    return { checked: false, valid: null, mode: null };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyBimiSvgUrl(svgUrl: string, timeoutMs: number): Promise<{
  accessible: boolean | null;
  valid: boolean | null;
  errors: string[];
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 4000));
  try {
    // BIMI SVG fetchers require a direct 200 without redirects, but we follow once or check 200 directly.
    const res = await fetch(svgUrl, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AudityxeBot/1.0; +https://audityxe.xyz)" },
    });
    if (res.status === 429 || res.status === 503) return { accessible: null, valid: null, errors: [] };
    if (!res.ok) return { accessible: false, valid: false, errors: [`HTTP ${res.status}`] };
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const text = (await res.text().catch(() => "")).slice(0, 40000);
    if (ct.includes("text/html") || /^\s*(<!doctype\s+html|<html\b)/i.test(text)) {
      return { accessible: false, valid: false, errors: ["Logo URL returned HTML instead of SVG."] };
    }
    const validation = validateBimiSvg(text, Buffer.byteLength(text, "utf8"));
    return { accessible: true, valid: validation.valid, errors: validation.errors };
  } catch {
    return { accessible: null, valid: null, errors: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkEmailAuthDns(hostname: string, timeoutMs = 6000): Promise<EmailAuthInfo> {
  const cleanHost = hostname.toLowerCase().replace(/\.$/, "");
  const apexDomain = extractApexDomain(cleanHost) || cleanHost;
  const isSubdomain = cleanHost !== apexDomain;
  const isPlatformSubdomain = isPlatformHostedSubdomain(cleanHost);
  const checkedDomain = apexDomain;

  const empty: EmailAuthInfo = {
    fetched: false,
    error: null,
    checkedDomain,
    isSubdomain,
    isPlatformSubdomain,
    txtLookupFailed: false,
    dmarcLookupFailed: false,
    dkimLookupFailed: false,
    hasNullMx: false,
    mxRecords: [],
    mxLookupFailed: false,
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
    dmarcRuaSyntaxValid: null,
    dmarcRuaError: null,
    dkimSelectorsChecked: COMMON_DKIM_SELECTORS,
    hasDkimOnAnyCommonSelector: false,
    dkimFoundSelector: null,
    hasRevokedDkimRecord: false,
    hasMtaStsDns: false,
    mtaStsId: null,
    mtaStsMode: null,
    mtaStsTxtValid: null,
    mtaStsLookupFailed: false,
    hasTlsRpt: false,
    tlsRptRua: null,
    tlsRptSyntaxValid: null,
    tlsRptLookupFailed: false,
    hasBimi: false,
    bimiRecord: null,
    bimiSvgUrl: null,
    bimiVmcUrl: null,
    bimiSvgAccessible: null,
    bimiSvgValid: null,
    bimiSvgErrors: [],
    bimiLookupFailed: false,
  };

  const withTimeout = <T>(p: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("DNS lookup timed out")), timeoutMs);
    });
    return Promise.race<T>([p, timeout]).finally(() => clearTimeout(timer!));
  };

  const txtCache = new Map<string, Promise<string[][]>>();
  const cachedResolveTxt = (host: string): Promise<string[][]> => {
    const key = host.toLowerCase();
    const existing = txtCache.get(key);
    if (existing) return existing;
    const p = withTimeout(dns.resolveTxt(key));
    txtCache.set(key, p);
    return p;
  };

  try {
    // 0. MX records (detect RFC 7505 Null MX `0 .` so non-mail domains don't false-fail!)
    let mxLookupFailed = false;
    let mxRecords: { exchange: string; priority: number }[] = [];
    try {
      const mxRaw = await withTimeout(dns.resolveMx(checkedDomain));
      mxRecords = mxRaw.map((r) => ({ exchange: r.exchange, priority: r.priority }));
    } catch (err) {
      if (!isDnsConfirmedAbsentError(err)) mxLookupFailed = true;
    }
    const { hasNullMx } = classifyMxRecords(mxRecords);

    // 1. SPF TXT records on organizational apex domain (and subdomain if distinct has its own SPF)
    let txtLookupFailed = false;
    let flatApex: string[] = [];
    try {
      const txtRecords = await cachedResolveTxt(checkedDomain);
      flatApex = txtRecords.map((parts) => parts.join(""));
    } catch (err) {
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
      } catch {
        /* ignore */
      }
    }

    const spfRecord = spfRecords[0] || null;
    const spfRecordCount = spfRecords.length;
    const parsedSpf = spfRecord ? parseSpfTokens(spfRecord) : null;
    const spfQualifier = parsedSpf?.qualifier ?? null;
    const spfIsPermissive = spfQualifier === "+all" || spfQualifier === "?all" || spfQualifier === "none";

    let spfLookupCount = 0;
    if (spfRecord) {
      const visited = new Set<string>();
      const safeLookup = async (h: string): Promise<string[][]> => {
        try {
          return await cachedResolveTxt(h);
        } catch {
          return [];
        }
      };
      spfLookupCount = await countSpfLookupsRecursive(spfLookupDomain, safeLookup, visited, 0);
    }
    const spfExceedsLookupLimit = spfLookupCount > 10;

    // 2. DMARC TXT records (_dmarc.<checkedDomain>, with subdomain fallback to _dmarc.<apexDomain>)
    let dmarcLookupFailed = false;
    let dmarcRecords: string[] = [];
    try {
      const dmarcTxt = await cachedResolveTxt(`_dmarc.${checkedDomain}`);
      dmarcRecords = dmarcTxt.map((p) => p.join("")).filter((r) => /^v=dmarc1(?:\s|;|$)/i.test(r.trim()));
    } catch (err) {
      if (!isDnsConfirmedAbsentError(err)) dmarcLookupFailed = true;
    }

    if (isSubdomain && dmarcRecords.length === 0 && !isPlatformSubdomain) {
      try {
        const subDmarcTxt = await cachedResolveTxt(`_dmarc.${cleanHost}`);
        const subDmarc = subDmarcTxt.map((p) => p.join("")).filter((r) => /^v=dmarc1(?:\s|;|$)/i.test(r.trim()));
        if (subDmarc.length > 0) dmarcRecords = subDmarc;
      } catch {
        /* ignore */
      }
    }

    const dmarcRecord = dmarcRecords[0] || null;
    const dmarcRecordCount = dmarcRecords.length;
    const parsedDmarc: ParsedDmarcRecord = dmarcRecord
      ? parseDmarcRecord(dmarcRecord)
      : { policy: null, pct: null, ruaRaw: null, rufRaw: null, ruaSyntaxValid: null, ruaError: null };

    // 3. DKIM, MTA-STS, TLS-RPT, and BIMI (run in parallel!)
    let dkimAnySucceeded = false;
    let dkimFoundSelector: string | null = null;
    let hasRevokedDkimRecord = false;
    let hasMtaStsDns = false;
    let mtaStsId: string | null = null;
    let mtaStsMode: "enforce" | "testing" | "none" | null = null;
    let mtaStsTxtValid: boolean | null = null;
    let mtaStsLookupFailed = false;
    let hasTlsRpt = false;
    let tlsRptRua: string | null = null;
    let tlsRptSyntaxValid: boolean | null = null;
    let tlsRptLookupFailed = false;
    let hasBimi = false;
    let bimiRecord: string | null = null;
    let bimiSvgUrl: string | null = null;
    let bimiVmcUrl: string | null = null;
    let bimiSvgAccessible: boolean | null = null;
    let bimiSvgValid: boolean | null = null;
    let bimiSvgErrors: string[] = [];
    let bimiLookupFailed = false;

    const dkimPromise = Promise.all(
      COMMON_DKIM_SELECTORS.map(async (selector) => {
        try {
          const recs = await cachedResolveTxt(`${selector}._domainkey.${checkedDomain}`);
          dkimAnySucceeded = true;
          for (const parts of recs) {
            const cls = classifyDkimRecord(parts.join(""));
            if (cls === "valid" && !dkimFoundSelector) dkimFoundSelector = selector;
            if (cls === "revoked") hasRevokedDkimRecord = true;
          }
        } catch (err) {
          if (isDnsConfirmedAbsentError(err)) {
            dkimAnySucceeded = true;
          }
        }
      })
    );

    const mtaStsPromise = (async () => {
      try {
        const recs = await cachedResolveTxt(`_mta-sts.${checkedDomain}`);
        const parsed = parseMtaStsDnsRecord(recs.map((p) => p.join("")));
        hasMtaStsDns = parsed.found;
        mtaStsId = parsed.id;
        mtaStsTxtValid = parsed.found ? parsed.valid : null;
        if (parsed.found) {
          const policy = await fetchMtaStsPolicy(checkedDomain, timeoutMs);
          mtaStsMode = policy.mode;
          if (policy.checked && policy.valid === false) mtaStsTxtValid = false;
        }
      } catch (err) {
        if (!isDnsConfirmedAbsentError(err)) mtaStsLookupFailed = true;
      }
    })();

    const tlsRptPromise = (async () => {
      try {
        const recs = await cachedResolveTxt(`_smtp._tls.${checkedDomain}`);
        const parsed = parseTlsRptRecord(recs.map((p) => p.join("")));
        hasTlsRpt = parsed.found;
        tlsRptRua = parsed.rua;
        tlsRptSyntaxValid = parsed.found ? parsed.valid : null;
      } catch (err) {
        if (!isDnsConfirmedAbsentError(err)) tlsRptLookupFailed = true;
      }
    })();

    const bimiPromise = (async () => {
      try {
        const recs = await cachedResolveTxt(`default._bimi.${checkedDomain}`);
        const parsed = parseBimiRecord(recs.map((p) => p.join("")));
        hasBimi = parsed.found;
        bimiRecord = parsed.raw;
        bimiSvgUrl = parsed.svgUrl;
        bimiVmcUrl = parsed.vmcUrl;
        if (parsed.found && parsed.svgUrl) {
          const svgCheck = await verifyBimiSvgUrl(parsed.svgUrl, timeoutMs);
          bimiSvgAccessible = svgCheck.accessible;
          bimiSvgValid = svgCheck.valid;
          bimiSvgErrors = svgCheck.errors;
        }
      } catch (err) {
        if (!isDnsConfirmedAbsentError(err)) bimiLookupFailed = true;
      }
    })();

    await Promise.all([dkimPromise, mtaStsPromise, tlsRptPromise, bimiPromise]);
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
      hasNullMx,
      mxRecords,
      mxLookupFailed,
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
      dmarcRuaSyntaxValid: parsedDmarc.ruaSyntaxValid,
      dmarcRuaError: parsedDmarc.ruaError,
      dkimSelectorsChecked: COMMON_DKIM_SELECTORS,
      hasDkimOnAnyCommonSelector: dkimFoundSelector !== null,
      dkimFoundSelector,
      hasRevokedDkimRecord,
      hasMtaStsDns,
      mtaStsId,
      mtaStsMode,
      mtaStsTxtValid,
      mtaStsLookupFailed,
      hasTlsRpt,
      tlsRptRua,
      tlsRptSyntaxValid,
      tlsRptLookupFailed,
      hasBimi,
      bimiRecord,
      bimiSvgUrl,
      bimiVmcUrl,
      bimiSvgAccessible,
      bimiSvgValid,
      bimiSvgErrors,
      bimiLookupFailed,
    };
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : "DNS lookup failed." };
  }
}
