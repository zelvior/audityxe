"use client";

import { useCallback, useEffect, useState } from "react";
import { useAdminApi } from "@/components/admin/AdminShell";
import { Badge, Card, Notice, Spinner, btn, btnPrimary, inputCls, useFlash } from "@/components/admin/ui";

interface KelviqState {
  standardPlanId: string | null; proPlanId: string | null; cardEnabled: boolean;
  effective: { standard: string | null; pro: string | null };
  envFallback: { standard: boolean; pro: boolean };
  keysConfigured: boolean; updatedAt: string | null; updatedBy: string | null;
}

export function KelviqCard() {
  const api = useAdminApi(); const [msg, flash, clear] = useFlash();
  const [kq, setKq] = useState<KelviqState | null>(null);
  const [draft, setDraft] = useState({ standard: "", pro: "" }); const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const load = useCallback(async () => {
    setLoadError("");
    const r = await api("/api/admin/content");
    if (r.ok && r.data?.kelviq) {
      setKq(r.data.kelviq);
      setDraft({ standard: r.data.kelviq.standardPlanId || "", pro: r.data.kelviq.proPlanId || "" });
    } else {
      setLoadError(r.error || "Couldn't load card payment settings.");
    }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  async function save(body: Record<string, unknown>, ok: string) {
    setBusy(true); const r = await api("/api/admin/content", { method: "PUT", body: { kelviq: body } }); setBusy(false);
    if (!r.ok) return flash("error", r.error || "Save failed.");
    flash("success", ok); load();
  }

  if (!kq) {
    return (
      <Card title="Card payments (Kelviq)">
        {loadError ? (
          <div className="space-y-3">
            <Notice kind="error">{loadError}</Notice>
            <button className={btn} onClick={load}>Retry</button>
          </div>
        ) : (
          <Spinner />
        )}
      </Card>
    );
  }
  const planIdInput = (plan: "standard" | "pro", label: string) => (
    <div key={plan}>
      <label className="text-[11px] text-text-secondary" htmlFor={`kq-${plan}`}>
        {label} plan identifier {kq[`${plan === "standard" ? "standardPlanId" : "proPlanId"}`] && <Badge tone="warn">custom</Badge>}
      </label>
      <div className="flex gap-2 mt-1">
        <input id={`kq-${plan}`} className={inputCls} value={draft[plan]} placeholder={kq.effective[plan] || "not set"}
          onChange={(e) => setDraft({ ...draft, [plan]: e.target.value })} />
        <button className={btnPrimary} disabled={busy || draft[plan].trim() === (kq[plan === "standard" ? "standardPlanId" : "proPlanId"] || "")}
          onClick={() => save({ [plan === "standard" ? "standardPlanId" : "proPlanId"]: draft[plan].trim() || null }, "Plan identifier saved. New checkouts use it now.")}>Save</button>
      </div>
      <p className="text-[10px] text-text-secondary mt-1">
        {kq.effective[plan] ? <>Using <span className="font-mono">{kq.effective[plan]}</span></> : "Not set. Card checkout for this plan is unavailable."}
        {!kq[plan === "standard" ? "standardPlanId" : "proPlanId"] && kq.envFallback[plan] && " (from env fallback)"}
      </p>
    </div>
  );
  return (
    <Card title="Card payments (Kelviq)">
      {msg && <div className="mb-3"><Notice kind={msg.kind} onClose={clear}>{msg.text}</Notice></div>}
      {!kq.keysConfigured && (
        <p className="text-xs text-rose mb-3">The server API key or webhook secret is missing in Vercel. Card checkout stays off until both are set.</p>
      )}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <span className="text-sm">Card checkout is</span>
        <Badge tone={kq.cardEnabled ? "good" : "warn"}>{kq.cardEnabled ? "on" : "paused"}</Badge>
        <button className={btnPrimary} disabled={busy || (!kq.cardEnabled && !kq.keysConfigured)} onClick={() => save({ cardEnabled: !kq.cardEnabled }, kq.cardEnabled ? "Card checkout paused. Pricing shows crypto only." : "Card checkout is on. The pricing page now offers it.")}>
          {kq.cardEnabled ? "Pause card" : "Turn card on"}
        </button>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        {planIdInput("standard", "Standard")}
        {planIdInput("pro", "Pro")}
      </div>
      <p className="text-[11px] text-text-secondary mt-3">
        Plan identifiers come from the Kelviq dashboard. The previous identifier still credits purchases already in progress. API keys and the webhook secret are set only in Vercel, never here.
      </p>
    </Card>
  );
}
