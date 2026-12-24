import { adminDb } from "./firebase/admin";
import { FieldValue, Query, QueryDocumentSnapshot, Timestamp } from "firebase-admin/firestore";
import { incrementCounter, recordDailyEvent } from "./counters";
import { AuditResult } from "./types";

export interface AuditIssueCounts {
  critical: number;
  warning: number;
  pass: number;
  unverified: number;
}

export interface AuditLogInput {
  url: string;
  uid: string | null;
  email: string | null;
  plan: string;
  score: number | null;
  status: "success" | "failed";
  error?: string;
  hostname?: string | null;
  securityGrade?: string | null;
  categoryScores?: Record<string, number> | null;
  issueCounts?: AuditIssueCounts | null;
  previousScore?: number | null;
  scoreDelta?: number | null;
  fixedCount?: number | null;
  regressedCount?: number | null;
}

export function normalizeAuditHostname(raw: string): string {
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return raw.trim().toLowerCase().replace(/^www\./, "");
  }
}

export function extractAuditHistoryMeta(result: AuditResult): {
  hostname: string;
  securityGrade: string | null;
  categoryScores: Record<string, number>;
  issueCounts: AuditIssueCounts;
} {
  const allFindings = (result.modules || []).flatMap((m) => m.findings || []);
  const issueCounts: AuditIssueCounts = {
    critical: allFindings.filter((f) => f.status === "fail" && !f.unverifiable).length,
    warning: allFindings.filter((f) => (f.status === "warn" || f.status === "warning") && !f.unverifiable).length,
    pass: allFindings.filter((f) => f.status === "pass" && !f.unverifiable).length,
    unverified: allFindings.filter((f) => !!f.unverifiable).length,
  };
  const categoryScores: Record<string, number> = {};
  for (const c of result.categories || []) {
    categoryScores[c.key] = c.score;
  }
  return {
    hostname: normalizeAuditHostname(result.url),
    securityGrade: result.securityGrade ?? null,
    categoryScores,
    issueCounts,
  };
}

/**
 * Bounded, append-only history row per audit run. Powers Audit
 * Management, the signed-in user's "My Sites" score trend history in /account,
 * and the total/failed audit counters — counters themselves live in
 * `counters/global` + `dailyStats/{date}` (see lib/counters.ts).
 */
export async function logAuditRecord(input: AuditLogInput): Promise<void> {
  const db = adminDb();
  const hostname = input.hostname ?? (input.url ? normalizeAuditHostname(input.url) : null);

  let previousScore = input.previousScore ?? null;
  let scoreDelta = input.scoreDelta ?? null;
  if (previousScore === null && input.uid && hostname && input.status === "success" && typeof input.score === "number") {
    try {
      const prev = await getLatestUserAuditForHost(input.uid, hostname);
      if (prev && typeof prev.score === "number") {
        previousScore = prev.score;
        scoreDelta = Math.round((input.score - prev.score) * 10) / 10;
      }
    } catch {
      /* best-effort trend delta */
    }
  }

  await db.collection("audits").add({
    url: input.url.slice(0, 2048),
    hostname: hostname ? hostname.slice(0, 255) : null,
    uid: input.uid,
    email: input.email,
    plan: input.plan,
    score: input.score,
    securityGrade: input.securityGrade ?? null,
    categoryScores: input.categoryScores ?? null,
    issueCounts: input.issueCounts ?? null,
    previousScore,
    scoreDelta,
    fixedCount: typeof input.fixedCount === "number" ? input.fixedCount : null,
    regressedCount: typeof input.regressedCount === "number" ? input.regressedCount : null,
    status: input.status,
    error: input.error ? input.error.slice(0, 500) : null,
    createdAt: FieldValue.serverTimestamp(),
  });

  if (input.status === "success") {
    incrementCounter("totalAuditsAllTime").catch(() => {});
    recordDailyEvent("audits").catch(() => {});
  } else {
    incrementCounter("totalAuditsAllTime").catch(() => {});
    incrementCounter("failedAuditsAllTime").catch(() => {});
    recordDailyEvent("audits").catch(() => {});
    recordDailyEvent("failedAudits").catch(() => {});
  }
}

export interface AuditListItem {
  id: string;
  url: string;
  hostname: string;
  uid: string | null;
  email: string | null;
  plan: string;
  score: number | null;
  securityGrade: string | null;
  categoryScores: Record<string, number> | null;
  issueCounts: AuditIssueCounts | null;
  previousScore: number | null;
  scoreDelta: number | null;
  fixedCount: number | null;
  regressedCount: number | null;
  status: "success" | "failed";
  error: string | null;
  createdAt: string | null;
}

function toItem(doc: QueryDocumentSnapshot): AuditListItem {
  const d = doc.data();
  const url = d.url || "";
  return {
    id: doc.id,
    url,
    hostname: typeof d.hostname === "string" && d.hostname ? d.hostname : url ? normalizeAuditHostname(url) : "",
    uid: d.uid || null,
    email: d.email || null,
    plan: d.plan || "free",
    score: typeof d.score === "number" ? d.score : null,
    securityGrade: typeof d.securityGrade === "string" ? d.securityGrade : null,
    categoryScores:
      d.categoryScores && typeof d.categoryScores === "object" ? (d.categoryScores as Record<string, number>) : null,
    issueCounts:
      d.issueCounts && typeof d.issueCounts === "object" ? (d.issueCounts as AuditIssueCounts) : null,
    previousScore: typeof d.previousScore === "number" ? d.previousScore : null,
    scoreDelta: typeof d.scoreDelta === "number" ? d.scoreDelta : null,
    fixedCount: typeof d.fixedCount === "number" ? d.fixedCount : null,
    regressedCount: typeof d.regressedCount === "number" ? d.regressedCount : null,
    status: d.status === "failed" ? "failed" : "success",
    error: d.error || null,
    createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : d.createdAt || null,
  };
}

function parseTimeMs(iso: string | null): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/** Lists recent audits for Audit Management, newest first. */
export async function listAuditsForAdmin(opts: {
  query?: string;
  status?: "success" | "failed";
  limit?: number;
}): Promise<AuditListItem[]> {
  const db = adminDb();
  const cappedLimit = Math.min(Math.max(1, opts.limit || 50), 100);

  let q: Query = db.collection("audits").orderBy("createdAt", "desc");
  if (opts.status) q = q.where("status", "==", opts.status);
  const snap = await q.limit(500).get();

  const query = (opts.query || "").trim().toLowerCase();
  const items: AuditListItem[] = [];
  for (const doc of snap.docs) {
    const item = toItem(doc);
    if (
      query &&
      !(
        item.url.toLowerCase().includes(query) ||
        item.email?.toLowerCase().includes(query) ||
        item.uid?.toLowerCase().includes(query)
      )
    ) {
      continue;
    }
    items.push(item);
    if (items.length >= cappedLimit) break;
  }
  return items;
}

export async function getAuditForAdmin(id: string): Promise<AuditListItem | null> {
  const snap = await adminDb().collection("audits").doc(id).get();
  if (!snap.exists) return null;
  return toItem(snap as QueryDocumentSnapshot);
}

export async function deleteAuditRecord(id: string): Promise<void> {
  await adminDb().collection("audits").doc(id).delete();
}

/** Total/failed audit counts via cheap server-side count() aggregation queries. */
export async function getAuditCounts(): Promise<{ total: number; failed: number }> {
  const db = adminDb();
  const [totalSnap, failedSnap] = await Promise.all([
    db.collection("audits").count().get(),
    db.collection("audits").where("status", "==", "failed").count().get(),
  ]);
  return { total: totalSnap.data().count, failed: failedSnap.data().count };
}

export interface SiteTimelinePoint {
  id: string;
  score: number;
  securityGrade: string | null;
  scoreDelta: number | null;
  fixedCount: number | null;
  regressedCount: number | null;
  createdAt: string | null;
  categoryScores: Record<string, number> | null;
  issueCounts: AuditIssueCounts | null;
}

export interface SiteHistorySummary {
  hostname: string;
  url: string;
  latestScore: number | null;
  latestSecurityGrade: string | null;
  latestDate: string | null;
  previousScore: number | null;
  scoreDelta: number | null;
  latestFixedCount: number | null;
  latestRegressedCount: number | null;
  bestScore: number | null;
  auditCount: number;
  latestCategories: Record<string, number> | null;
  timeline: SiteTimelinePoint[];
}

/**
 * Pure grouping & trend calculation function (exported for deterministic unit tests).
 * Works immediately with any Firestore query without requiring composite indexes.
 */
export function summarizeUserSiteHistory(records: AuditListItem[]): SiteHistorySummary[] {
  const byHost = new Map<string, AuditListItem[]>();
  for (const rec of records) {
    if (rec.status !== "success" || typeof rec.score !== "number") continue;
    const host = rec.hostname || normalizeAuditHostname(rec.url);
    if (!host) continue;
    const list = byHost.get(host) || [];
    list.push(rec);
    byHost.set(host, list);
  }

  const summaries: SiteHistorySummary[] = [];
  for (const [hostname, list] of byHost.entries()) {
    // Sort chronologically oldest -> newest for trend computation
    const asc = [...list].sort((a, b) => parseTimeMs(a.createdAt) - parseTimeMs(b.createdAt));
    const timeline: SiteTimelinePoint[] = [];
    let prevScore: number | null = null;
    let bestScore: number | null = null;

    for (const r of asc) {
      const sc = r.score as number;
      if (bestScore === null || sc > bestScore) bestScore = sc;
      const computedDelta =
        typeof r.scoreDelta === "number"
          ? r.scoreDelta
          : prevScore !== null
            ? Math.round((sc - prevScore) * 10) / 10
            : null;
      timeline.push({
        id: r.id,
        score: sc,
        securityGrade: r.securityGrade,
        scoreDelta: computedDelta,
        fixedCount: r.fixedCount,
        regressedCount: r.regressedCount,
        createdAt: r.createdAt,
        categoryScores: r.categoryScores,
        issueCounts: r.issueCounts,
      });
      prevScore = sc;
    }

    const latest = timeline[timeline.length - 1];
    const prevPoint = timeline.length >= 2 ? timeline[timeline.length - 2] : null;
    const latestRec = asc[asc.length - 1];

    summaries.push({
      hostname,
      url: latestRec.url || hostname,
      latestScore: latest.score,
      latestSecurityGrade: latest.securityGrade,
      latestDate: latest.createdAt,
      previousScore: prevPoint ? prevPoint.score : latestRec.previousScore,
      scoreDelta: latest.scoreDelta,
      latestFixedCount: latest.fixedCount,
      latestRegressedCount: latest.regressedCount,
      bestScore,
      auditCount: timeline.length,
      latestCategories: latest.categoryScores,
      timeline: timeline.slice(-20), // last 20 runs per site for clean charts
    });
  }

  // Most recently audited site first
  summaries.sort((a, b) => parseTimeMs(b.latestDate) - parseTimeMs(a.latestDate));
  return summaries;
}

/**
 * Fetches a signed-in user's recent audits from Firestore using a single-field
 * equality filter (`where("uid", "==", uid)`) and sorts in memory so it works
 * out-of-the-box on any Firestore project with zero composite index setup!
 */
export async function listUserAudits(uid: string, limit = 120): Promise<{
  sites: SiteHistorySummary[];
  totalRuns: number;
}> {
  const db = adminDb();
  const snap = await db.collection("audits").where("uid", "==", uid).limit(limit).get();
  const items = snap.docs.map((d) => toItem(d));
  const totalRuns = items.filter((i) => i.status === "success").length;
  const sites = summarizeUserSiteHistory(items);
  return { sites, totalRuns };
}

async function getLatestUserAuditForHost(uid: string, hostname: string): Promise<AuditListItem | null> {
  const db = adminDb();
  const snap = await db.collection("audits").where("uid", "==", uid).limit(50).get();
  const items = snap.docs
    .map((d) => toItem(d))
    .filter((i) => i.status === "success" && (i.hostname === hostname || normalizeAuditHostname(i.url) === hostname))
    .sort((a, b) => parseTimeMs(b.createdAt) - parseTimeMs(a.createdAt));
  return items[0] ?? null;
}
