import { adminDb } from "./firebase/admin";
import { FieldValue, QueryDocumentSnapshot, Timestamp } from "firebase-admin/firestore";
import { getGlobalCounters, incrementCounter, recordDailyEvent } from "./counters";

/**
 * What we keep about an audit. Nothing else.
 *
 * Firestore `audits` documents hold only: the URL (and its hostname), the signed-in owner's uid
 * (so My Sites can list the user's own runs), the overall score, and the score change from the
 * previous run. The full result, findings, grades, category scores, emails, plans, and error
 * text are never written. Failed runs write no document; they only bump the aggregate counter.
 */
export interface AuditLogInput {
  url: string;
  uid: string | null;
  score: number;
}

export function normalizeAuditHostname(raw: string): string {
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return raw.trim().toLowerCase().replace(/^www\./, "");
  }
}

/** Append-only score row per successful audit. Powers My Sites trends and the admin Audits list. */
export async function logAuditRecord(input: AuditLogInput): Promise<void> {
  const db = adminDb();
  const hostname = normalizeAuditHostname(input.url);

  let previousScore: number | null = null;
  let scoreDelta: number | null = null;
  if (input.uid && hostname) {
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
    score: input.score,
    previousScore,
    scoreDelta,
    createdAt: FieldValue.serverTimestamp(),
  });

  incrementCounter("totalAuditsAllTime").catch(() => {});
  recordDailyEvent("audits").catch(() => {});
}

/** Counts a failed run in the aggregate counters only. No per-audit document is written. */
export function recordAuditFailure(): void {
  incrementCounter("totalAuditsAllTime").catch(() => {});
  incrementCounter("failedAuditsAllTime").catch(() => {});
  recordDailyEvent("audits").catch(() => {});
  recordDailyEvent("failedAudits").catch(() => {});
}

export interface AuditListItem {
  id: string;
  url: string;
  hostname: string;
  uid: string | null;
  score: number | null;
  previousScore: number | null;
  scoreDelta: number | null;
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
    score: typeof d.score === "number" ? d.score : null,
    previousScore: typeof d.previousScore === "number" ? d.previousScore : null,
    scoreDelta: typeof d.scoreDelta === "number" ? d.scoreDelta : null,
    createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : d.createdAt || null,
  };
}

function parseTimeMs(iso: string | null): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/** Lists recent audits for the admin Audits tab, newest first. */
export async function listAuditsForAdmin(opts: { query?: string; limit?: number }): Promise<AuditListItem[]> {
  const db = adminDb();
  const cappedLimit = Math.min(Math.max(1, opts.limit || 50), 100);

  const snap = await db.collection("audits").orderBy("createdAt", "desc").limit(500).get();

  const query = (opts.query || "").trim().toLowerCase();
  const items: AuditListItem[] = [];
  for (const doc of snap.docs) {
    const item = toItem(doc);
    if (query && !(item.url.toLowerCase().includes(query) || item.uid?.toLowerCase().includes(query))) {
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

/** Total audit documents (successful runs) and the aggregate failed-run counter. */
export async function getAuditCounts(): Promise<{ total: number; failed: number }> {
  const db = adminDb();
  const [totalSnap, globals] = await Promise.all([db.collection("audits").count().get(), getGlobalCounters()]);
  return { total: totalSnap.data().count, failed: globals.failedAuditsAllTime };
}

export interface SiteTimelinePoint {
  id: string;
  score: number;
  scoreDelta: number | null;
  createdAt: string | null;
}

export interface SiteHistorySummary {
  hostname: string;
  url: string;
  latestScore: number | null;
  latestDate: string | null;
  previousScore: number | null;
  scoreDelta: number | null;
  bestScore: number | null;
  auditCount: number;
  timeline: SiteTimelinePoint[];
}

/**
 * Pure grouping and trend calculation (exported for deterministic tests).
 * Works on any Firestore query without composite indexes.
 */
export function summarizeUserSiteHistory(records: AuditListItem[]): SiteHistorySummary[] {
  const byHost = new Map<string, AuditListItem[]>();
  for (const rec of records) {
    if (typeof rec.score !== "number") continue;
    const host = rec.hostname || normalizeAuditHostname(rec.url);
    if (!host) continue;
    const list = byHost.get(host) || [];
    list.push(rec);
    byHost.set(host, list);
  }

  const summaries: SiteHistorySummary[] = [];
  for (const [hostname, list] of byHost.entries()) {
    // Oldest -> newest for trend computation
    const asc = [...list].sort((a, b) => parseTimeMs(a.createdAt) - parseTimeMs(b.createdAt));
    const timeline: SiteTimelinePoint[] = [];
    let prevScore: number | null = null;
    let bestScore: number | null = null;

    for (const r of asc) {
      const sc = r.score as number;
      if (bestScore === null || sc > bestScore) bestScore = sc;
      const computedDelta =
        typeof r.scoreDelta === "number" ? r.scoreDelta : prevScore !== null ? Math.round((sc - prevScore) * 10) / 10 : null;
      timeline.push({ id: r.id, score: sc, scoreDelta: computedDelta, createdAt: r.createdAt });
      prevScore = sc;
    }

    const latest = timeline[timeline.length - 1];
    const prevPoint = timeline.length >= 2 ? timeline[timeline.length - 2] : null;
    const latestRec = asc[asc.length - 1];

    summaries.push({
      hostname,
      url: latestRec.url || hostname,
      latestScore: latest.score,
      latestDate: latest.createdAt,
      previousScore: prevPoint ? prevPoint.score : latestRec.previousScore,
      scoreDelta: latest.scoreDelta,
      bestScore,
      auditCount: timeline.length,
      timeline: timeline.slice(-20), // last 20 runs per site
    });
  }

  // Most recently audited site first
  summaries.sort((a, b) => parseTimeMs(b.latestDate) - parseTimeMs(a.latestDate));
  return summaries;
}

/**
 * A signed-in user's audit rows, via a single equality filter (`where("uid", "==", uid)`),
 * sorted in memory so no composite index is needed.
 */
export async function listUserAudits(uid: string, limit = 120): Promise<{
  sites: SiteHistorySummary[];
  totalRuns: number;
}> {
  const db = adminDb();
  const snap = await db.collection("audits").where("uid", "==", uid).limit(limit).get();
  const items = snap.docs.map((d) => toItem(d));
  return { sites: summarizeUserSiteHistory(items), totalRuns: items.length };
}

async function getLatestUserAuditForHost(uid: string, hostname: string): Promise<AuditListItem | null> {
  const db = adminDb();
  const snap = await db.collection("audits").where("uid", "==", uid).limit(50).get();
  const items = snap.docs
    .map((d) => toItem(d))
    .filter((i) => i.hostname === hostname || normalizeAuditHostname(i.url) === hostname)
    .sort((a, b) => parseTimeMs(b.createdAt) - parseTimeMs(a.createdAt));
  return items[0] ?? null;
}
