import { AuditResult, CategoryScore, FixItem, SecurityGrade } from "./types";
import { EMPTY_PAGESPEED_SUMMARY } from "./pagespeed";

/**
 * Compact, privacy-preserving shared report payload encoded entirely in the
 * URL fragment (`#r=...`) so audit data never touches server logs or databases.
 * Bulky base64 screenshots are stripped to keep share links short and fast.
 */
export interface SharedReportPayload {
  v: 1;
  u: string;
  o: number;
  vd: string;
  cm: AuditResult["crawlMode"];
  sg?: SecurityGrade;
  c: { k: string; l: string; s: number }[];
  f: FixItem[];
  m: {
    i: string;
    l: string;
    st: "good" | "warning" | "critical";
    sc: number | null;
    sm: string;
    fd: {
      l: string;
      s: "pass" | "warn" | "fail";
      sv?: "critical" | "high" | "medium" | "low";
      uv?: boolean;
      dt: string;
      ev?: string | null;
    }[];
  }[];
}

/** Compact LZSS-style prefix/back-reference compressor (pure UTF-16 safe ASCII/base64, zero deps). */
function compressToUrlSafeBase64(input: string): string {
  const utf8 = typeof Buffer !== "undefined" ? new Uint8Array(Buffer.from(input, "utf8")) : new TextEncoder().encode(input);
  // Simple LZ77-style back-reference stream operating on bytes -> compact binary -> base64url
  const out: number[] = [];
  const windowSize = 4096;
  const maxMatch = 18;
  const hashTable = new Map<number, number>();

  const hash3 = (pos: number): number =>
    pos + 2 < utf8.length ? ((utf8[pos] << 16) | (utf8[pos + 1] << 8) | utf8[pos + 2]) : -1;

  let i = 0;
  let flagPos = -1;
  let flagBit = 8;

  const pushFlag = (isMatch: boolean) => {
    if (flagBit >= 8) {
      flagPos = out.length;
      out.push(0);
      flagBit = 0;
    }
    if (isMatch) out[flagPos] |= 1 << flagBit;
    flagBit++;
  };

  while (i < utf8.length) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + 2 < utf8.length) {
      const h = hash3(i);
      const prev = hashTable.get(h);
      hashTable.set(h, i);
      if (prev !== undefined && i - prev <= windowSize && i - prev > 0) {
        const dist = i - prev;
        let len = 0;
        while (len < maxMatch && i + len < utf8.length && utf8[prev + len] === utf8[i + len]) {
          len++;
        }
        if (len >= 3) {
          bestLen = len;
          bestDist = dist;
        }
      }
    }

    if (bestLen >= 3) {
      pushFlag(true);
      const distM1 = bestDist - 1;
      const lenM3 = bestLen - 3;
      out.push((distM1 >> 4) & 0xff, ((distM1 & 0x0f) << 4) | (lenM3 & 0x0f));
      // Update hash table for skipped positions
      const end = Math.min(i + bestLen, utf8.length - 2);
      for (let k = i + 1; k < end; k++) {
        hashTable.set(hash3(k), k);
      }
      i += bestLen;
    } else {
      pushFlag(false);
      out.push(utf8[i]);
      i++;
    }
  }

  const bytes = new Uint8Array(out);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64url");
  }
  let bin = "";
  for (let k = 0; k < bytes.length; k++) bin += String.fromCharCode(bytes[k]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decompressFromUrlSafeBase64(encoded: string): string {
  let bytes: Uint8Array;
  if (typeof Buffer !== "undefined") {
    bytes = new Uint8Array(Buffer.from(encoded, "base64url"));
  } else {
    const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  }

  const out: number[] = [];
  let i = 0;
  let flags = 0;
  let flagBit = 8;

  while (i < bytes.length) {
    if (flagBit >= 8) {
      if (i >= bytes.length) break;
      flags = bytes[i++];
      flagBit = 0;
    }
    const isMatch = (flags & (1 << flagBit)) !== 0;
    flagBit++;
    if (!isMatch) {
      out.push(bytes[i++]);
    } else {
      if (i + 1 >= bytes.length) break;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const dist = ((b1 << 4) | (b2 >> 4)) + 1;
      const len = (b2 & 0x0f) + 3;
      const start = out.length - dist;
      for (let k = 0; k < len; k++) {
        out.push(out[start + k]);
      }
    }
  }

  const decoded = new Uint8Array(out);
  return typeof Buffer !== "undefined" ? Buffer.from(decoded).toString("utf8") : new TextDecoder().decode(decoded);
}

/**
 * Builds a compact shareable representation of an AuditResult (omitting huge
 * base64 screenshots so the URL fragment stays compact and privacy-preserving).
 */
export function buildSharedReportPayload(result: AuditResult): SharedReportPayload {
  return {
    v: 1,
    u: result.url,
    o: result.overall,
    vd: result.verdict,
    cm: result.crawlMode,
    ...(result.securityGrade ? { sg: result.securityGrade } : {}),
    c: result.categories.map((cat) => ({ k: cat.key, l: cat.label, s: cat.score })),
    f: result.fixes.slice(0, 8),
    m: result.modules.map((mod) => ({
      i: mod.id,
      l: mod.label,
      st: mod.status,
      sc: mod.score,
      sm: mod.summary,
      fd: mod.findings.slice(0, 25).map((f) => ({
        l: f.label,
        s: f.status === "warning" ? "warn" : f.status,
        ...(f.severity ? { sv: f.severity } : {}),
        ...(f.unverifiable ? { uv: true } : {}),
        dt: f.detail.slice(0, 240),
        ...(f.evidence ? { ev: f.evidence.slice(0, 120) } : {}),
      })),
    })),
  };
}

/**
 * Encodes an AuditResult into a URL-safe `#r=...` fragment payload.
 */
export function encodeSharedReport(result: AuditResult): string {
  const payload = buildSharedReportPayload(result);
  const json = JSON.stringify(payload);
  return compressToUrlSafeBase64(json);
}

/**
 * Decodes a `#r=...` encoded string back into a full AuditResult-compatible view.
 * Returns null on malformed input (never throws into UI).
 */
export function decodeSharedReport(encoded: string): AuditResult | null {
  try {
    const cleaned = encoded.replace(/^#r=/, "").trim();
    if (!cleaned || cleaned.length > 250000) return null;
    const json = decompressFromUrlSafeBase64(cleaned);
    const parsed = JSON.parse(json) as SharedReportPayload;
    if (parsed.v !== 1 || typeof parsed.u !== "string" || typeof parsed.o !== "number") {
      return null;
    }

    const categories: CategoryScore[] = (parsed.c || []).map((c) => ({
      key: c.k as CategoryScore["key"],
      label: c.l,
      score: c.s,
      findings: [],
      metrics: {},
    }));

    const modules = (parsed.m || []).map((mod) => ({
      id: mod.i,
      label: mod.l,
      status: mod.st,
      score: mod.sc,
      summary: mod.sm,
      findings: (mod.fd || []).map((f) => ({
        label: f.l,
        status: f.s,
        severity: f.sv,
        unverifiable: f.uv,
        detail: f.dt,
        evidence: f.ev ?? null,
      })),
    }));

    return {
      url: parsed.u,
      overall: parsed.o,
      verdict: parsed.vd,
      crawlMode: parsed.cm || "fast",
      securityGrade: parsed.sg,
      categories,
      fixes: parsed.f || [],
      xPost: "",
      linkedinPost: "",
      modules,
      pageSpeed: { ...EMPTY_PAGESPEED_SUMMARY, attempted: false },
      crux: {
        available: false,
        reason: "not_configured",
        origin: null,
        url: null,
        scope: null,
        collectionPeriod: null,
        metrics: [],
      },
      banner: {
        headline: `${parsed.u} scored ${parsed.o.toFixed(1)}/10`,
        tagline: parsed.vd,
        accentWord: `${parsed.o.toFixed(1)}/10`,
        layout: "centered-badge",
      },
    };
  } catch {
    return null;
  }
}

/**
 * Builds the complete shareable read-only URL (with `#r=...` compressed state)
 * and the corresponding `/api/og` dynamic OpenGraph preview URL.
 */
export function buildShareableReportUrl(origin: string, result: AuditResult): {
  shareUrl: string;
  fragment: string;
  ogImageUrl: string;
} {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const fragment = `#r=${encodeSharedReport(result)}`;
  const shareUrl = `${cleanOrigin}/${fragment}`;
  const params = new URLSearchParams({
    u: result.url,
    s: result.overall.toFixed(1),
    v: result.verdict,
  });
  if (result.securityGrade) params.set("g", result.securityGrade);
  return {
    shareUrl,
    fragment,
    ogImageUrl: `${cleanOrigin}/api/og?${params.toString()}`,
  };
}
