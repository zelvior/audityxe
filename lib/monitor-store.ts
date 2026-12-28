import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "./firebase/admin";
import { MonitorRecord } from "./monitors";

// Monitors are written only by the server (Firestore rules deny client access).
//   monitors/{id}  { uid, url, host, threshold, webhookUrl, lastScore, lastCheckedAt, createdAt }
// Only the site URL, its overall score, and timestamps are stored. No audit findings or HTML.

const COLLECTION = "monitors";

function toRecord(id: string, data: FirebaseFirestore.DocumentData): MonitorRecord | null {
  if (typeof data.uid !== "string" || typeof data.url !== "string" || typeof data.host !== "string") return null;
  const iso = (v: unknown): string | null => (v instanceof Timestamp ? v.toDate().toISOString() : typeof v === "string" ? v : null);
  return {
    id,
    uid: data.uid,
    url: data.url,
    host: data.host,
    threshold: typeof data.threshold === "number" ? data.threshold : 0.5,
    webhookUrl: typeof data.webhookUrl === "string" ? data.webhookUrl : null,
    lastScore: typeof data.lastScore === "number" ? data.lastScore : null,
    lastCheckedAt: iso(data.lastCheckedAt),
    createdAt: iso(data.createdAt) ?? new Date(0).toISOString(),
  };
}

export async function listMonitorsForUser(uid: string): Promise<MonitorRecord[]> {
  const snap = await adminDb().collection(COLLECTION).where("uid", "==", uid).limit(20).get();
  return snap.docs.map((d) => toRecord(d.id, d.data())).filter((m): m is MonitorRecord => m !== null);
}

export async function countMonitorsForUser(uid: string): Promise<number> {
  const snap = await adminDb().collection(COLLECTION).where("uid", "==", uid).count().get();
  return snap.data().count;
}

export async function createMonitor(input: {
  uid: string;
  url: string;
  host: string;
  threshold: number;
  webhookUrl: string | null;
}): Promise<string> {
  const ref = await adminDb().collection(COLLECTION).add({
    uid: input.uid,
    url: input.url,
    host: input.host,
    threshold: input.threshold,
    webhookUrl: input.webhookUrl,
    lastScore: null,
    lastCheckedAt: null,
    createdAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

/** Deletes only if the monitor belongs to `uid`. Returns false when it doesn't exist or isn't theirs. */
export async function deleteMonitorForUser(uid: string, id: string): Promise<boolean> {
  const ref = adminDb().collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.uid !== uid) return false;
  await ref.delete();
  return true;
}

/** Monitors whose last check is missing or older than `intervalMs`, oldest first. */
export async function dueMonitors(limit: number, cutoffIso: string): Promise<MonitorRecord[]> {
  const cutoff = Timestamp.fromDate(new Date(cutoffIso));
  const snap = await adminDb()
    .collection(COLLECTION)
    .where("lastCheckedAt", "<=", cutoff)
    .orderBy("lastCheckedAt", "asc")
    .limit(limit)
    .get();
  const never = await adminDb().collection(COLLECTION).where("lastCheckedAt", "==", null).limit(limit).get();
  const seen = new Set<string>();
  const out: MonitorRecord[] = [];
  for (const d of [...never.docs, ...snap.docs]) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const rec = toRecord(d.id, d.data());
    if (rec) out.push(rec);
    if (out.length >= limit) break;
  }
  return out;
}

export async function recordMonitorCheck(id: string, score: number, at: Date = new Date()): Promise<void> {
  await adminDb().collection(COLLECTION).doc(id).update({
    lastScore: score,
    lastCheckedAt: Timestamp.fromDate(at),
  });
}
