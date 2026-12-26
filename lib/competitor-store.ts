import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "./firebase/admin";
import { Snapshot } from "./competitors";

// Competitor monitoring storage. Two collections, both written only by the server:
//   competitor_watch/{host}      { host, url, addedAt }       hosts to monitor (added in the Firestore console)
//   competitor_snapshots/{auto}  { host, score, at, ... }     one overall score per audit run
// Snapshots keep only the host, overall score, and time. No findings, HTML, or requester data.

export interface WatchedSite {
  host: string;
  url: string;
}

export async function listWatchedSites(limit = 5): Promise<WatchedSite[]> {
  const snap = await adminDb().collection("competitor_watch").limit(limit).get();
  const out: WatchedSite[] = [];
  for (const d of snap.docs) {
    const data = d.data();
    if (typeof data.host !== "string" || typeof data.url !== "string") continue;
    if (!/^https:\/\//.test(data.url)) continue;
    out.push({ host: data.host.toLowerCase(), url: data.url });
  }
  return out;
}

export async function recordSnapshot(host: string, score: number, at: Date = new Date()): Promise<void> {
  if (!Number.isFinite(score) || score < 0 || score > 10) throw new Error("Score must be 0–10.");
  await adminDb().collection("competitor_snapshots").add({
    host: host.toLowerCase(),
    score,
    at: Timestamp.fromDate(at),
    recordedAt: FieldValue.serverTimestamp(),
  });
}

/** The most recent snapshot per host within the last `days`, for the comparison views. */
export async function recentSnapshots(days = 30, maxDocs = 1000): Promise<Snapshot[]> {
  const since = Timestamp.fromMillis(Date.now() - days * 24 * 60 * 60 * 1000);
  const snap = await adminDb()
    .collection("competitor_snapshots")
    .where("at", ">=", since)
    .orderBy("at", "desc")
    .limit(maxDocs)
    .get();
  return snap.docs.map((d) => {
    const data = d.data();
    const at = data.at instanceof Timestamp ? data.at.toDate().toISOString() : new Date(0).toISOString();
    return { host: String(data.host), score: Number(data.score), at };
  });
}
