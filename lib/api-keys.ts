import { randomBytes, createHash } from "crypto";
import { adminDb } from "./firebase/admin";
import { FieldValue, QueryDocumentSnapshot } from "firebase-admin/firestore";
import { Timestamp } from "firebase-admin/firestore";
import { effectivePlan } from "./rate-limit";

/**
 * This module is the only way an API key gets created. Keys are only ever
 * issued to Pro accounts, either by an admin (app/api/admin/api-keys) or by
 * the owner themselves from Settings → API keys (app/api/account/api-keys:
 * verified email, Pro plan, at most MAX_ACTIVE_KEYS_PER_USER live keys). The
 * raw key is shown exactly once at creation time (same pattern as
 * GitHub/Stripe keys); only its SHA-256 hash is ever persisted, so a
 * Firestore leak doesn't leak usable credentials.
 *
 * The CLI (audityxe-cli) and the VS Code extension REQUIRE a key: every audit
 * they run executes on Audityxe's servers under the key owner's account.
 *
 * A key rides on its owner's *own* account limits (see
 * resolveApiKeyIdentity) rather than carrying its own separate quota —
 * that's the "linked to the account, uses the account's rate limits"
 * behavior that was asked for. If the owner's plan is ever downgraded
 * away from Pro (expiry, admin action, etc.) the key stops working
 * immediately without needing to be separately revoked, because plan
 * is re-checked live on every single request, never cached on the key
 * document itself.
 */

const KEY_PREFIX = "atx_live_";
const COLLECTION = "api_keys";
export const MAX_ACTIVE_KEYS_PER_USER = 5;

type AnyDb = any;

/** Current plan of an account, read live (never cached on the key). */
async function planOf(db: AnyDb, uid: string): Promise<string> {
  const snap = await db.collection("users").doc(uid).get();
  return effectivePlan(snap.exists ? snap.data() : undefined).plan;
}

export interface ApiKeyDoc {
  id: string; // sha256 hash — also the Firestore doc id
  uid: string;
  email: string | null;
  label: string;
  keyPreview: string; // last 4 chars only, for admin display
  createdAt: string | null;
  createdBy: string; // admin email that issued it
  lastUsedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

export class ApiKeyError extends Error {}

function hashKey(rawKey: string): string {
  return createHash("sha256").update(rawKey, "utf8").digest("hex");
}

function generateRawKey(): string {
  return KEY_PREFIX + randomBytes(24).toString("base64url");
}

function tsToIso(v: unknown): string | null {
  // Duck-typed rather than `instanceof Timestamp`: if two copies of
  // firebase-admin end up resolved (a real possibility depending on how
  // a CI's fresh `npm ci` dedupes vs. a local install), an instance from
  // one copy won't satisfy `instanceof` against the other copy's class,
  // even though it's functionally identical. Checking for a callable
  // `toDate` is what actually matters here and works regardless.
  if (v && typeof v === "object" && typeof (v as { toDate?: unknown }).toDate === "function") {
    return (v as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

/** Admin-only: mint a new key for a given uid. Throws if the account
 * isn't currently on the Pro plan — a key is only ever issued to an
 * account that can actually use it. Returns the raw key ONCE; it is
 * never retrievable again after this call returns. */
export async function createApiKey(params: {
  uid: string;
  email: string | null;
  label: string;
  adminEmail: string;
  db?: AnyDb;
}): Promise<{ rawKey: string; doc: ApiKeyDoc }> {
  const db = params.db || adminDb();
  const plan = await planOf(db, params.uid);
  if (plan !== "pro") {
    throw new ApiKeyError("API keys can only be issued to accounts on the Pro plan.");
  }
  const label = (params.label || "").replace(/[\x00-\x1F\x7F]/g, " ").trim().slice(0, 80) || "Unnamed key";

  const rawKey = generateRawKey();
  const id = hashKey(rawKey);

  const doc = {
    uid: params.uid,
    email: params.email,
    label,
    keyPreview: rawKey.slice(-4),
    createdAt: Timestamp.now(),
    createdBy: params.adminEmail,
    lastUsedAt: null,
    revoked: false,
    revokedAt: null,
  };
  await db.collection(COLLECTION).doc(id).set(doc);

  return {
    rawKey,
    doc: {
      id,
      uid: params.uid,
      email: params.email,
      label,
      keyPreview: rawKey.slice(-4),
      createdAt: new Date().toISOString(),
      createdBy: params.adminEmail,
      lastUsedAt: null,
      revoked: false,
      revokedAt: null,
    },
  };
}

/** Admin-only: full key list, hashes/raw keys never included. */
export async function listApiKeys(): Promise<ApiKeyDoc[]> {
  const db = adminDb();
  const snap = await db.collection(COLLECTION).orderBy("createdAt", "desc").limit(500).get();
  return snap.docs.map((d: QueryDocumentSnapshot) => {
    const data = d.data();
    return {
      id: d.id,
      uid: data.uid,
      email: data.email ?? null,
      label: data.label,
      keyPreview: data.keyPreview,
      createdAt: tsToIso(data.createdAt),
      createdBy: data.createdBy,
      lastUsedAt: tsToIso(data.lastUsedAt),
      revoked: !!data.revoked,
      revokedAt: tsToIso(data.revokedAt),
    };
  });
}

/** Admin-only: permanently disable a key. Irreversible by design —
 * issuing a fresh key is cheap, silently un-revoking a leaked one is
 * the kind of mistake this doesn't allow. */
export async function revokeApiKey(id: string): Promise<void> {
  const db = adminDb();
  const ref = db.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiKeyError("Key not found.");
  await ref.update({ revoked: true, revokedAt: FieldValue.serverTimestamp() });
}

export interface ResolvedApiKeyIdentity {
  uid: string;
  email: string | null;
  label: string;
  keyPreview: string;
}

/** Called on every /api/audit request carrying an `x-api-key` header.
 * Validates the key, confirms the owning account is still Pro right
 * now (not just at issuance time), and records last-used — all in one
 * lookup so a revoked or downgraded key fails closed rather than open. */
export async function resolveApiKeyIdentity(rawKey: string, db: AnyDb = adminDb()): Promise<ResolvedApiKeyIdentity> {
  if (!rawKey || !rawKey.startsWith(KEY_PREFIX)) {
    throw new ApiKeyError("Invalid API key.");
  }
  const id = hashKey(rawKey);
  const ref = db.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiKeyError("Invalid API key.");

  const data = snap.data() as { uid: string; email: string | null; revoked: boolean; label?: string; keyPreview?: string };
  if (data.revoked) throw new ApiKeyError("This API key has been revoked.");

  const plan = await planOf(db, data.uid);
  if (plan !== "pro") {
    throw new ApiKeyError("This API key's account is no longer on the Pro plan.");
  }

  ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {
    // Best-effort telemetry only — never block or fail the request over it.
  });

  return { uid: data.uid, email: data.email ?? null, label: data.label || "API key", keyPreview: data.keyPreview || "" };
}

// ---- self-serve (Settings → API keys) -------------------------------------------

export interface OwnKey {
  id: string;
  label: string;
  keyPreview: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

const toOwnKey = (id: string, d: Record<string, unknown>): OwnKey => ({
  id,
  label: String(d.label || "API key"),
  keyPreview: String(d.keyPreview || ""),
  createdAt: tsToIso(d.createdAt),
  lastUsedAt: tsToIso(d.lastUsedAt),
  revoked: !!d.revoked,
  revokedAt: tsToIso(d.revokedAt),
});

/** The caller's own keys (hash id, label, last 4 chars — never the key itself). Equality-only query: no composite index needed. */
export async function listOwnApiKeys(uid: string, db: AnyDb = adminDb()): Promise<OwnKey[]> {
  const snap = await db.collection(COLLECTION).where("uid", "==", uid).limit(100).get();
  return (snap.docs as { id: string; data(): Record<string, unknown> }[])
    .map((d) => toOwnKey(d.id, d.data()))
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

/** Self-serve creation: Pro only, and at most MAX_ACTIVE_KEYS_PER_USER live keys. */
export async function createOwnApiKey(params: { uid: string; email: string | null; label: string; db?: AnyDb }): Promise<{ rawKey: string; doc: ApiKeyDoc }> {
  const db = params.db || adminDb();
  const live = (await listOwnApiKeys(params.uid, db)).filter((k) => !k.revoked).length;
  if (live >= MAX_ACTIVE_KEYS_PER_USER) {
    throw new ApiKeyError(`You already have ${MAX_ACTIVE_KEYS_PER_USER} active API keys. Revoke one before creating another.`);
  }
  return createApiKey({ uid: params.uid, email: params.email, label: params.label, adminEmail: params.email || "self-serve", db });
}

/** Revokes a key only if it belongs to `uid`. Irreversible. */
export async function revokeOwnApiKey(uid: string, id: string, db: AnyDb = adminDb()): Promise<void> {
  const ref = db.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  // Same message for "missing" and "not yours" so key ids can't be probed.
  if (!snap.exists || snap.data()?.uid !== uid) throw new ApiKeyError("Key not found.");
  if (snap.data()?.revoked) return;
  await ref.update({ revoked: true, revokedAt: Timestamp.now() });
}
