import { NextRequest, NextResponse } from "next/server";
import { adminGate, adminFail } from "@/lib/admin-api";
import { adminDb } from "@/lib/firebase/admin";
import { logAdminAction } from "@/lib/admin-log";
import { CONTENT_BLOCKS, getEffectivePrices, getSiteContent, savePrices, saveSiteContent } from "@/lib/site-config";
import { getKelviqRuntime, saveKelviqSettings } from "@/lib/kelviq-settings";
import { kelviqConfigError } from "@/lib/kelviq";
import { defaultPlanCopy, getPlanCatalog, PLAN_COPY_LIMITS, savePlanCatalog } from "@/lib/plan-catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Everything the Content page edits: prices, text blocks, categories, card-payment settings. */
export async function GET(req: NextRequest) {
  try {
    await adminGate(req);
    const db = adminDb();
    const [prices, content, kq, plans] = await Promise.all([
      getEffectivePrices(db, { fresh: true }),
      getSiteContent(db, { fresh: true }),
      getKelviqRuntime(db),
      getPlanCatalog(db),
    ]);
    const planDefaults = { free: defaultPlanCopy("free"), standard: defaultPlanCopy("standard"), pro: defaultPlanCopy("pro") };
    // Only non-secret settings are returned. Whether the keys are present is shown as a boolean.
    const kelviq = {
      standardPlanId: kq.settings.standardPlanId,
      proPlanId: kq.settings.proPlanId,
      cardEnabled: kq.cardEnabled,
      effective: { standard: kq.planIds.standard, pro: kq.planIds.pro },
      envFallback: { standard: !!process.env.KELVIQ_PLAN_STANDARD, pro: !!process.env.KELVIQ_PLAN_PRO },
      keysConfigured: kelviqConfigError() === null && !!process.env.KELVIQ_WEBHOOK_SECRET,
      updatedAt: kq.settings.updatedAt,
      updatedBy: kq.settings.updatedBy,
    };
    return NextResponse.json({ prices, content, kelviq, plans, planDefaults, planLimits: PLAN_COPY_LIMITS, blockDefs: CONTENT_BLOCKS });
  } catch (err) {
    return adminFail(err, "Failed to load content settings.");
  }
}

/** PUT { prices?: {standard?,pro?}, blocks?: {...}, categories?: string[] } — any subset. */
export async function PUT(req: NextRequest) {
  try {
    const identity = await adminGate(req);
    const body = await req.json().catch(() => ({}));
    const actor = identity.email || "admin";
    const db = adminDb();
    const out: Record<string, unknown> = {};
    if (body?.prices !== undefined) {
      const r = await savePrices(db, body.prices || {}, actor);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
      out.prices = r.prices;
      await logAdminAction(actor, "prices_update", null, JSON.stringify(body.prices).slice(0, 200));
    }
    if (body?.plans !== undefined) {
      const r = await savePlanCatalog(db, body.plans || {}, actor);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
      out.plans = r.plans;
      await logAdminAction(actor, "plans_update", null, Object.keys(body.plans || {}).join(",").slice(0, 200));
    }
    if (body?.kelviq !== undefined) {
      // Card can't be switched on until the server has its Kelviq keys. Otherwise pricing would
      // offer card and every checkout would fail.
      const keysOk = kelviqConfigError() === null && !!process.env.KELVIQ_WEBHOOK_SECRET;
      if (body.kelviq?.cardEnabled === true && !keysOk) {
        return NextResponse.json(
          { error: "Set KELVIQ_SERVER_API_KEY and KELVIQ_WEBHOOK_SECRET in Vercel before turning card on." },
          { status: 400 }
        );
      }
      const r = await saveKelviqSettings(db, body.kelviq || {}, actor);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
      out.kelviq = r.settings;
      await logAdminAction(actor, "payments_update", null, JSON.stringify(Object.keys(body.kelviq || {})).slice(0, 200));
    }
    if (body?.blocks !== undefined || body?.categories !== undefined) {
      const r = await saveSiteContent(db, { blocks: body.blocks, categories: body.categories }, actor);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
      out.content = r.content;
      await logAdminAction(actor, "content_update", null, Object.keys({ ...(body.blocks || {}), ...(body.categories ? { categories: 1 } : {}) }).join(",").slice(0, 200));
    }
    if (!Object.keys(out).length) return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return adminFail(err, "Failed to save.", 400);
  }
}
