// Storage for the MCP OAuth server. The in-memory store is for tests and local use.
// The Firestore store is used in production; codes and rate counters are changed inside transactions.

import { createHash } from "node:crypto";
import type { OAuthClient, AuthCodeRecord, OAuthStore, TokenRecord } from "./mcp-oauth";
import type { RateStore } from "./mcp-ratelimit";

export const COLLECTIONS = {
  clients: "mcp_oauth_clients",
  codes: "mcp_oauth_codes",
  tokens: "mcp_oauth_tokens",
  rate: "mcp_rate_limits",
} as const;

export function createMemoryOAuthStore(): OAuthStore & { _tokens: Map<string, TokenRecord> } {
  const clients = new Map<string, OAuthClient>();
  const codes = new Map<string, AuthCodeRecord>();
  const tokens = new Map<string, TokenRecord>();
  return {
    _tokens: tokens,
    async putClient(c) { clients.set(c.clientId, { ...c, redirectUris: [...c.redirectUris] }); },
    async getClient(id) { const c = clients.get(id); return c ? { ...c, redirectUris: [...c.redirectUris] } : null; },
    async putCode(c) { codes.set(c.codeHash, { ...c }); },
    async takeCode(hash) {
      const c = codes.get(hash);
      codes.delete(hash);
      return c ? { ...c } : null;
    },
    async putToken(t) { tokens.set(t.tokenHash, { ...t }); },
    async getToken(hash) { const t = tokens.get(hash); return t ? { ...t } : null; },
    async markUsed(hash) {
      const t = tokens.get(hash);
      if (!t || t.used) return false;
      t.used = true;
      return true;
    },
    async revokeFamily(familyId) {
      for (const t of tokens.values()) if (t.familyId === familyId) t.revoked = true;
    },
  };
}

export function createMemoryRateStore(): RateStore {
  const counts = new Map<string, { count: number; expiresAt: number }>();
  return {
    async increment(key, expiresAt, now) {
      for (const [k, v] of counts) if (v.expiresAt <= now) counts.delete(k);
      const cur = counts.get(key);
      if (cur && cur.expiresAt > now) {
        cur.count += 1;
        return cur.count;
      }
      counts.set(key, { count: 1, expiresAt });
      return 1;
    },
  };
}

/** The Firestore admin client. Passed in by callers, so this module never loads firebase-admin itself. */
export type Db = import("firebase-admin/firestore").Firestore;

/** Firestore-backed store. Document IDs are SHA-256 hashes of secrets, never raw secrets. */
export function firestoreOAuthStore(db: Db): OAuthStore {
  return {
    async putClient(c) {
      await db.collection(COLLECTIONS.clients).doc(c.clientId).set(c);
    },
    async getClient(id) {
      const snap = await db.collection(COLLECTIONS.clients).doc(id).get();
      return snap.exists ? (snap.data() as OAuthClient) : null;
    },
    async putCode(c) {
      await db.collection(COLLECTIONS.codes).doc(c.codeHash).set(c);
    },
    async takeCode(hash) {
      const ref = db.collection(COLLECTIONS.codes).doc(hash);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const data = snap.data() as AuthCodeRecord;
        tx.delete(ref);
        return data;
      });
    },
    async putToken(t) {
      await db.collection(COLLECTIONS.tokens).doc(t.tokenHash).set(t);
    },
    async getToken(hash) {
      const snap = await db.collection(COLLECTIONS.tokens).doc(hash).get();
      return snap.exists ? (snap.data() as TokenRecord) : null;
    },
    async markUsed(hash) {
      const ref = db.collection(COLLECTIONS.tokens).doc(hash);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || (snap.data() as TokenRecord).used) return false;
        tx.update(ref, { used: true });
        return true;
      });
    },
    async revokeFamily(familyId) {
      const snap = await db.collection(COLLECTIONS.tokens).where("familyId", "==", familyId).get();
      await Promise.all(snap.docs.map((d) => d.ref.update({ revoked: true })));
    },
  };
}

export function firestoreRateStore(db: Db): RateStore {
  return {
    async increment(key, expiresAt, now) {
      const ref = db.collection(COLLECTIONS.rate).doc(createHash("sha256").update(key).digest("hex"));
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const cur = snap.exists ? (snap.data() as { count: number; expiresAt: number }) : null;
        const count = cur && cur.expiresAt > now ? cur.count + 1 : 1;
        tx.set(ref, { count, expiresAt });
        return count;
      });
    },
  };
}
