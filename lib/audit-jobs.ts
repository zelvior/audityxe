import { adminDb } from "./firebase/admin";

// Legacy purge only. Audit results are no longer written to Firestore. The background-job flow
// that stored them has been removed. This keeps deleting documents that older releases left in
// the `auditJobs` collection, so nothing stays past its TTL. The Cloudflare worker's retention
// policy does the same job on its own schedule.

const COLLECTION = "auditJobs";
const JOB_TTL_MS = 24 * 60 * 60 * 1000;

/** Called by the scheduled cleanup route only. */
export async function deleteExpiredAuditJobs(): Promise<number> {
  const db = adminDb();
  const cutoff = new Date(Date.now() - JOB_TTL_MS).toISOString();
  const snap = await db.collection(COLLECTION).where("createdAt", "<", cutoff).limit(500).get();
  if (snap.empty) return 0;
  const batch = db.batch();
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  return snap.size;
}
