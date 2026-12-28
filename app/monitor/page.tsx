"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Bell, Loader2, Trash2, TrendingDown } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import NotificationEnabler from "@/components/NotificationEnabler";
import { useAuth } from "@/context/AuthContext";
import { fetchJson } from "@/lib/fetch-json";
import { MONITOR_DEFAULT_THRESHOLD, MONITOR_THRESHOLDS } from "@/lib/monitors";

interface MonitorView {
  id: string;
  url: string;
  host: string;
  threshold: number;
  webhook: string | null;
  lastScore: number | null;
  lastCheckedAt: string | null;
}

function MonitorPageInner() {
  const { user, loading, getToken } = useAuth();
  const params = useSearchParams();
  const [monitors, setMonitors] = useState<MonitorView[]>([]);
  const [limit, setLimit] = useState(3);
  const [listLoading, setListLoading] = useState(true);
  const [site, setSite] = useState(params.get("url") || "");
  const [threshold, setThreshold] = useState<number>(MONITOR_DEFAULT_THRESHOLD);
  const [webhook, setWebhook] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const token = await getToken();
    const { ok, data, error: err } = await fetchJson<{ monitors: MonitorView[]; limit: number }>("/api/monitors", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (ok && data) {
      setMonitors(data.monitors);
      setLimit(data.limit);
    } else {
      setError(err || "Couldn't load your monitors.");
    }
    setListLoading(false);
  }, [getToken]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  async function addMonitor(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    const token = await getToken();
    const { ok, data, error: err } = await fetchJson<{ ok: boolean }>("/api/monitors", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ url: site, threshold, webhookUrl: webhook.trim() || undefined }),
    });
    setSaving(false);
    if (!ok || !data) {
      setError(err || "Couldn't add that site.");
      return;
    }
    setSite("");
    setWebhook("");
    setNotice("Added. The first check runs on the next daily pass.");
    void load();
  }

  async function removeMonitor(id: string) {
    const token = await getToken();
    const { ok, error: err } = await fetchJson(`/api/monitors?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!ok) setError(err || "Couldn't remove that monitor.");
    else void load();
  }

  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <Loader2 size={22} className="animate-spin text-text-secondary" />
      </main>
    );
  }

  return (
    <main className="min-h-screen flex flex-col">
      <Header />
      <div className="flex-1 px-4 sm:px-6 py-8 sm:py-12">
        <div className="max-w-2xl mx-auto">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-text-secondary hover:text-primary transition mb-6">
            <ArrowLeft size={14} /> Back
          </Link>
          <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight mb-2">Site monitoring</h1>
          <p className="text-sm text-text-secondary mb-6">
            We re-audit each site once a day. If the score drops by your chosen amount, you get a push notification
            and, if you add one, a Slack or Discord message. Monitors store only the site, its score, and the times.
          </p>

          {!user ? (
            <div className="glass rounded-card p-6 text-sm">
              <p className="mb-3">Sign in to add sites to monitor.</p>
              <Link href="/login" className="inline-flex items-center rounded-btn bg-primary text-white px-4 py-2 font-semibold">
                Sign in
              </Link>
            </div>
          ) : (
            <>
              <div className="glass rounded-card p-4 sm:p-6 mb-6">
                <h2 className="font-display font-semibold text-base mb-3 inline-flex items-center gap-2">
                  <Bell size={16} /> Push alerts on this device
                </h2>
                <NotificationEnabler onSatisfied={() => {}} />
              </div>

              <form onSubmit={addMonitor} className="glass rounded-card p-4 sm:p-6 mb-6 space-y-4" aria-describedby="monitor-help">
                <h2 className="font-display font-semibold text-base">Add a site</h2>
                <div>
                  <label htmlFor="monitor-site" className="block text-xs font-mono text-text-secondary mb-1">
                    Website
                  </label>
                  <input
                    id="monitor-site"
                    value={site}
                    onChange={(e) => setSite(e.target.value)}
                    placeholder="example.com"
                    required
                    autoComplete="url"
                    className="w-full min-h-[44px] rounded-btn border border-border bg-surface px-3 text-sm"
                  />
                </div>
                <fieldset>
                  <legend className="block text-xs font-mono text-text-secondary mb-1">Alert when the score drops by</legend>
                  <div className="inline-flex rounded-btn border border-border p-1 gap-1" role="radiogroup">
                    {MONITOR_THRESHOLDS.map((t) => (
                      <button
                        key={t}
                        type="button"
                        role="radio"
                        aria-checked={threshold === t}
                        onClick={() => setThreshold(t)}
                        className={`min-h-[36px] px-3 rounded-btn text-sm font-semibold transition ${
                          threshold === t ? "bg-primary text-white" : "text-text-secondary hover:text-primary"
                        }`}
                      >
                        {t} pt{t === 1 ? "" : "s"}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div>
                  <label htmlFor="monitor-webhook" className="block text-xs font-mono text-text-secondary mb-1">
                    Slack or Discord webhook (optional)
                  </label>
                  <input
                    id="monitor-webhook"
                    value={webhook}
                    onChange={(e) => setWebhook(e.target.value)}
                    placeholder="https://hooks.slack.com/services/…"
                    type="url"
                    className="w-full min-h-[44px] rounded-btn border border-border bg-surface px-3 text-sm"
                  />
                  <p id="monitor-help" className="text-xs text-text-secondary mt-1">
                    Only Slack and Discord incoming webhooks work. The address is stored and never shown in full.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={saving || monitors.length >= limit}
                  className="inline-flex items-center gap-2 min-h-[44px] rounded-btn bg-primary text-white px-5 font-semibold disabled:opacity-50"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />} Start monitoring
                </button>
                {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
                {notice && <p role="status" className="text-sm text-emerald">{notice}</p>}
              </form>

              <section aria-labelledby="monitor-list">
                <h2 id="monitor-list" className="font-display font-semibold text-base mb-3">
                  Your sites{" "}
                  <span className="text-text-secondary font-normal text-sm">
                    ({monitors.length} of {limit})
                  </span>
                </h2>
                {listLoading ? (
                  <Loader2 size={18} className="animate-spin text-text-secondary" />
                ) : monitors.length === 0 ? (
                  <p className="text-sm text-text-secondary">No sites yet.</p>
                ) : (
                  <ul className="space-y-3">
                    {monitors.map((m) => (
                      <li key={m.id} className="glass rounded-card p-4 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{m.host}</p>
                          <p className="text-xs text-text-secondary font-mono">
                            Score {m.lastScore != null ? m.lastScore.toFixed(1) : "—"} · alert at −{m.threshold}
                            {m.webhook ? ` · webhook ${m.webhook}` : ""}
                          </p>
                          <p className="text-xs text-text-secondary">
                            {m.lastCheckedAt ? `Checked ${new Date(m.lastCheckedAt).toLocaleDateString()}` : "Waiting for the first check"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <TrendingDown size={16} className="text-text-secondary" aria-hidden="true" />
                          <button
                            type="button"
                            onClick={() => removeMonitor(m.id)}
                            aria-label={`Stop monitoring ${m.host}`}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-btn text-text-secondary hover:text-red-500"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </div>
      <Footer />
    </main>
  );
}

export default function MonitorPage() {
  return (
    <Suspense fallback={null}>
      <MonitorPageInner />
    </Suspense>
  );
}
