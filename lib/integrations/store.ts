import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../firebase/admin";
import { encryptSecret, decryptSecret } from "../crypto";
import { isSafeVercelId } from "./vercel";

// Vercel connections, one document per user: vercel_connections/{uid}.
// Stored: the encrypted access token, the team id if the install is for a team, and per project:
// its name, whether it's watched, the last checked deployment id (to avoid re-auditing the same
// build), and the last score, URL and time. No findings or page content are kept.

const COLLECTION = "vercel_connections";

export interface WatchedVercelProject {
  name: string;
  watch: boolean;
  lastDeploymentUid: string | null;
  lastScore: number | null;
  lastUrl: string | null;
  lastCheckedAt: string | null;
}

export interface VercelConnection {
  uid: string;
  accessToken: string;
  teamId: string | null;
  projects: Record<string, WatchedVercelProject>;
}

type StoredDoc = {
  encryptedToken?: string;
  teamId?: string | null;
  projects?: Record<string, WatchedVercelProject>;
};

function toConnection(uid: string, data: StoredDoc): VercelConnection | null {
  const token = data.encryptedToken ? decryptSecret(data.encryptedToken) : null;
  if (!token) return null;
  return { uid, accessToken: token, teamId: data.teamId ?? null, projects: data.projects ?? {} };
}

export async function saveVercelConnection(uid: string, accessToken: string, teamId: string | null): Promise<void> {
  await adminDb().collection(COLLECTION).doc(uid).set(
    {
      encryptedToken: encryptSecret(accessToken),
      teamId,
      projects: {},
      updatedAt: new Date().toISOString(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

export async function getVercelConnection(uid: string): Promise<VercelConnection | null> {
  const snap = await adminDb().collection(COLLECTION).doc(uid).get();
  if (!snap.exists) return null;
  return toConnection(uid, snap.data() as StoredDoc);
}

export async function deleteVercelConnection(uid: string): Promise<void> {
  await adminDb().collection(COLLECTION).doc(uid).delete();
}

/** Updates one project entry. Whole-map writes avoid dotted field paths, since project ids can't be dotted. */
async function updateProject(uid: string, projectId: string, update: (current: WatchedVercelProject | undefined) => WatchedVercelProject): Promise<void> {
  if (!isSafeVercelId(projectId) || projectId.includes(".")) throw new Error("Invalid project id.");
  const ref = adminDb().collection(COLLECTION).doc(uid);
  await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("Vercel is not connected.");
    const data = snap.data() as StoredDoc;
    const projects = { ...(data.projects ?? {}) };
    projects[projectId] = update(projects[projectId]);
    tx.set(ref, { projects, updatedAt: new Date().toISOString() }, { merge: true });
  });
}

export async function setVercelWatch(uid: string, projectId: string, name: string, watch: boolean): Promise<void> {
  await updateProject(uid, projectId, (cur) => ({
    name,
    watch,
    lastDeploymentUid: cur?.lastDeploymentUid ?? null,
    lastScore: cur?.lastScore ?? null,
    lastUrl: cur?.lastUrl ?? null,
    lastCheckedAt: cur?.lastCheckedAt ?? null,
  }));
}

export async function recordVercelCheck(
  uid: string,
  projectId: string,
  check: { deploymentUid: string; score: number; url: string; at: string }
): Promise<void> {
  await updateProject(uid, projectId, (cur) => ({
    name: cur?.name ?? "",
    watch: cur?.watch ?? true,
    lastDeploymentUid: check.deploymentUid,
    lastScore: check.score,
    lastUrl: check.url,
    lastCheckedAt: check.at,
  }));
}

/** Connections for the scheduled job, oldest updates first, capped per run. */
export async function listVercelConnections(limit: number): Promise<VercelConnection[]> {
  const snap = await adminDb().collection(COLLECTION).orderBy("updatedAt", "asc").limit(limit).get();
  const out: VercelConnection[] = [];
  for (const d of snap.docs) {
    const conn = toConnection(d.id, d.data() as StoredDoc);
    if (conn) out.push(conn);
  }
  return out;
}
