import { adminDb } from "./firebase/admin";
import { PLANS, PlanId } from "./plans";

// Admin-editable plan copy (name, tagline, feature list), stored in config/plans. Prices live in
// config/pricing and Kelviq plan identifiers in config/payments. Daily audit limits and access
// rules stay in code on purpose, because they protect the service from abuse.

type AnyDb = any;

export const PLAN_COPY_LIMITS = { name: 40, tagline: 140, features: 12, feature: 160 } as const;

export interface PlanCopy {
  name: string;
  tagline: string;
  features: string[];
}
export type PlanCopyMap = Record<PlanId, PlanCopy>;

const PLAN_IDS: PlanId[] = ["free", "standard", "pro"];

export function defaultPlanCopy(id: PlanId): PlanCopy {
  const p = PLANS[id];
  return { name: p.name, tagline: p.tagline, features: [...p.features] };
}

const clean = (s: string) => s.replace(/[\x00-\x1F\x7F]/g, " ").replace(/\s+/g, " ").trim();

/** Stored copy is re-checked on read, so a malformed document falls back to the default. */
function parseCopy(raw: unknown): PlanCopy | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || typeof r.tagline !== "string" || !Array.isArray(r.features)) return null;
  const name = clean(r.name);
  const tagline = clean(r.tagline);
  const features = r.features.filter((f): f is string => typeof f === "string").map(clean).filter(Boolean);
  if (!name || name.length > PLAN_COPY_LIMITS.name || tagline.length > PLAN_COPY_LIMITS.tagline) return null;
  if (features.length > PLAN_COPY_LIMITS.features || features.some((f) => f.length > PLAN_COPY_LIMITS.feature)) return null;
  return { name, tagline, features };
}

export function resolvePlanCatalog(raw: Record<string, unknown> | null | undefined): PlanCopyMap {
  const out = {} as PlanCopyMap;
  for (const id of PLAN_IDS) {
    out[id] = parseCopy(raw?.[id]) ?? defaultPlanCopy(id);
  }
  return out;
}

export function validatePlanCopy(input: Partial<Record<PlanId, unknown>>):
  | { ok: true; value: Partial<Record<PlanId, PlanCopy | null>> }
  | { ok: false; error: string } {
  const value: Partial<Record<PlanId, PlanCopy | null>> = {};
  for (const id of PLAN_IDS) {
    const v = input[id];
    if (v === undefined) continue;
    if (v === null) {
      value[id] = null; // reset to the code default
      continue;
    }
    if (typeof v !== "object") return { ok: false, error: `${id} copy must be an object.` };
    const r = v as Record<string, unknown>;
    if (typeof r.name !== "string" || !clean(r.name)) return { ok: false, error: "Each plan needs a name." };
    if (clean(r.name).length > PLAN_COPY_LIMITS.name) return { ok: false, error: `Plan names are at most ${PLAN_COPY_LIMITS.name} characters.` };
    if (typeof r.tagline !== "string") return { ok: false, error: "Each plan needs a tagline." };
    if (clean(r.tagline).length > PLAN_COPY_LIMITS.tagline) return { ok: false, error: `Taglines are at most ${PLAN_COPY_LIMITS.tagline} characters.` };
    if (!Array.isArray(r.features)) return { ok: false, error: "Features must be a list." };
    const features = r.features.filter((f): f is string => typeof f === "string").map(clean).filter(Boolean);
    if (features.length > PLAN_COPY_LIMITS.features) return { ok: false, error: `At most ${PLAN_COPY_LIMITS.features} features per plan.` };
    if (features.some((f) => f.length > PLAN_COPY_LIMITS.feature)) return { ok: false, error: `Each feature is at most ${PLAN_COPY_LIMITS.feature} characters.` };
    value[id] = { name: clean(r.name), tagline: clean(r.tagline), features };
  }
  return { ok: true, value };
}

export async function getPlanCatalog(db: AnyDb = adminDb()): Promise<PlanCopyMap> {
  try {
    const snap = await db.collection("config").doc("plans").get();
    return resolvePlanCatalog(snap.exists ? (snap.data() as Record<string, unknown>) : null);
  } catch {
    return resolvePlanCatalog(null); // a Firestore hiccup falls back to the code default
  }
}

export async function savePlanCatalog(
  db: AnyDb,
  input: Partial<Record<PlanId, unknown>>,
  actor: string
): Promise<{ ok: true; plans: PlanCopyMap } | { ok: false; error: string }> {
  const v = validatePlanCopy(input);
  if (!v.ok) return v;
  const ref = db.collection("config").doc("plans");
  const snap = await ref.get();
  const next: Record<string, unknown> = { ...((snap.exists ? snap.data() : {}) as Record<string, unknown>) };
  for (const id of PLAN_IDS) {
    if (v.value[id] === undefined) continue;
    if (v.value[id] === null) delete next[id];
    else next[id] = v.value[id];
  }
  next.updatedAt = new Date().toISOString();
  next.updatedBy = actor;
  await ref.set(next);
  return { ok: true, plans: resolvePlanCatalog(next) };
}
