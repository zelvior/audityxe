import { adminDb } from "./firebase/admin";
import { kelviqEnvPlanIds, PaidPlan } from "./kelviq";

// Admin-editable Kelviq settings, stored in config/payments. Secrets never live here. They stay in
// Vercel env vars (KELVIQ_SERVER_API_KEY, KELVIQ_WEBHOOK_SECRET).

type AnyDb = any;

export const KELVIQ_PLAN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export interface KelviqSettings {
  /** Admin override; null means use the env fallback. */
  standardPlanId: string | null;
  proPlanId: string | null;
  /** Whether card checkout is offered at all. */
  cardEnabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface KelviqRuntime {
  /** Identifiers used to create new checkouts (override first, then env). */
  planIds: Record<PaidPlan, string | null>;
  /** Every identifier that may appear in a webhook for a paid plan, including the previous one. */
  acceptedPlanIds: Record<PaidPlan, string[]>;
  cardEnabled: boolean;
  settings: KelviqSettings;
}

export function resolveKelviqSettings(raw: Record<string, unknown> | null | undefined): KelviqSettings {
  const id = (v: unknown) => (typeof v === "string" && KELVIQ_PLAN_ID_RE.test(v) ? v : null);
  return {
    standardPlanId: id(raw?.standardPlanId),
    proPlanId: id(raw?.proPlanId),
    // Off until an admin turns it on, so card checkout never goes live before it is tested.
    cardEnabled: typeof raw?.cardEnabled === "boolean" ? raw.cardEnabled : false,
    updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : null,
    updatedBy: typeof raw?.updatedBy === "string" ? raw.updatedBy : null,
  };
}

export function validateKelviqSettings(input: {
  standardPlanId?: unknown;
  proPlanId?: unknown;
  cardEnabled?: unknown;
}): { ok: true; value: Partial<Pick<KelviqSettings, "standardPlanId" | "proPlanId" | "cardEnabled">> } | { ok: false; error: string } {
  const value: Partial<Pick<KelviqSettings, "standardPlanId" | "proPlanId" | "cardEnabled">> = {};
  for (const key of ["standardPlanId", "proPlanId"] as const) {
    const v = input[key];
    if (v === undefined) continue;
    if (v === null || v === "") {
      value[key] = null; // reset to the env fallback
      continue;
    }
    if (typeof v !== "string" || !KELVIQ_PLAN_ID_RE.test(v.trim())) {
      return { ok: false, error: "Plan identifiers use letters, numbers, hyphens, and underscores (max 64)." };
    }
    value[key] = v.trim();
  }
  if (input.cardEnabled !== undefined) {
    if (typeof input.cardEnabled !== "boolean") return { ok: false, error: "cardEnabled must be true or false." };
    value.cardEnabled = input.cardEnabled;
  }
  return { ok: true, value };
}

export async function getKelviqRuntime(db: AnyDb = adminDb()): Promise<KelviqRuntime> {
  let raw: Record<string, unknown> | null = null;
  try {
    const snap = await db.collection("config").doc("payments").get();
    raw = snap.exists ? (snap.data() as Record<string, unknown>) : null;
  } catch {
    raw = null; // on a Firestore error fall back to env, never to a guessed plan
  }
  const settings = resolveKelviqSettings(raw);
  const env = kelviqEnvPlanIds();
  const planIds = {
    standard: settings.standardPlanId ?? env.standard,
    pro: settings.proPlanId ?? env.pro,
  };
  // Previous and current identifiers are both accepted for webhooks, so changing one never drops a purchase in flight.
  const acceptedPlanIds = {
    standard: [...new Set([settings.standardPlanId, env.standard].filter((v): v is string => !!v))],
    pro: [...new Set([settings.proPlanId, env.pro].filter((v): v is string => !!v))],
  };
  return { planIds, acceptedPlanIds, cardEnabled: settings.cardEnabled, settings };
}

export async function saveKelviqSettings(
  db: AnyDb,
  input: Parameters<typeof validateKelviqSettings>[0],
  actor: string
): Promise<{ ok: true; settings: KelviqSettings } | { ok: false; error: string }> {
  const v = validateKelviqSettings(input);
  if (!v.ok) return v;
  const ref = db.collection("config").doc("payments");
  const snap = await ref.get();
  const next: Record<string, unknown> = { ...((snap.exists ? snap.data() : {}) as Record<string, unknown>) };
  for (const key of Object.keys(v.value) as (keyof typeof v.value)[]) {
    const val = v.value[key];
    if (val === null) delete next[key];
    else next[key] = val;
  }
  next.updatedAt = new Date().toISOString();
  next.updatedBy = actor;
  await ref.set(next);
  return { ok: true, settings: resolveKelviqSettings(next) };
}
