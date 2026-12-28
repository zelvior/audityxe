import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "../firebase/admin";

// One-time OAuth state, stored server-side. Each record is used once, expires after 10 minutes,
// and is bound to the user who started the flow and to the provider. The PKCE verifier is kept
// here, never in the browser or in a URL.
const COLLECTION = "oauth_states";
const TTL_MS = 10 * 60 * 1000;

export type OAuthProvider = "openrouter" | "vercel";

export async function saveOAuthState(input: { id: string; uid: string; provider: OAuthProvider; verifier?: string }): Promise<void> {
  await adminDb().collection(COLLECTION).doc(input.id).set({
    uid: input.uid,
    provider: input.provider,
    verifier: input.verifier ?? null,
    expiresAt: Timestamp.fromMillis(Date.now() + TTL_MS),
    createdAt: FieldValue.serverTimestamp(),
  });
}

/** Returns the record and deletes it in one transaction, so a state can never be replayed. */
export async function consumeOAuthState(
  id: string,
  provider: OAuthProvider
): Promise<{ uid: string; verifier: string | null } | null> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(id)) return null;
  const db = adminDb();
  const ref = db.collection(COLLECTION).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = snap.data() as { uid?: string; provider?: string; verifier?: string | null; expiresAt?: Timestamp };
    tx.delete(ref);
    if (data.provider !== provider || !data.uid) return null;
    if (!data.expiresAt || data.expiresAt.toMillis() < Date.now()) return null;
    return { uid: data.uid, verifier: data.verifier ?? null };
  });
}
