"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, Plug, RefreshCw } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import BottomSheet from "@/components/BottomSheet";
import { useAuth } from "@/context/AuthContext";
import { fetchJson } from "@/lib/fetch-json";

interface VercelProject {
  id: string;
  name: string;
  watch: boolean;
  lastScore: number | null;
  lastUrl: string | null;
  lastCheckedAt: string | null;
}

const NOTICES: Record<string, string> = {
  connected: "Connected.",
  error: "Something went wrong while connecting. Try again.",
  expired: "That connection link expired. Start again.",
};

function ConnectionsInner() {
  const { user, loading, getToken } = useAuth();
  const params = useSearchParams();
  const [openrouter, setOpenrouter] = useState<boolean | null>(null);
  const [vercel, setVercel] = useState<{ connected: boolean; reauthorize: boolean; projects: VercelProject[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<null | "openrouter" | "vercel">(null);

  const notice = (key: string) => {
    const v = params.get(key);
    return v ? NOTICES[v] ?? null : null;
  };

  const load = useCallback(async () => {
    const token = await getToken();
    const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const [o, v] = await Promise.all([
      fetchJson<{ connected: boolean }>("/api/integrations/openrouter", { headers: auth }),
      fetchJson<{ connected: boolean; reauthorize: boolean; projects: VercelProject[] }>("/api/integrations/vercel", { headers: auth }),
    ]);
    setOpenrouter(o.ok && o.data ? o.data.connected : false);
    setVercel(v.ok && v.data ? v.data : { connected: false, reauthorize: false, projects: [] });
  }, [getToken]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  async function connect(provider: "openrouter" | "vercel") {
    setBusy(provider);
    setError("");
    const token = await getToken();
    const { ok, data, error: err } = await fetchJson<{ url: string }>(`/api/integrations/${provider}/start`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!ok || !data?.url) {
      setBusy(null);
      setError(err || "Couldn't start the connection.");
      return;
    }
    window.location.href = data.url;
  }

  async function disconnect(provider: "openrouter" | "vercel") {
    setBusy(provider);
    const token = await getToken();
    const { ok, error: err } = await fetchJson(`/api/integrations/${provider}`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    setBusy(null);
    setConfirm(null);
    if (!ok) setError(err || "Couldn't disconnect.");
    else void load();
  }

  async function toggleWatch(p: VercelProject) {
    const token = await getToken();
    const { ok, error: err } = await fetchJson("/api/integrations/vercel/watch", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ projectId: p.id, watch: !p.watch }),
    });
    if (!ok) setError(err || "Couldn't update that project.");
    else void load();
  }

  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <Loader2 size={22} className="animate-spin text-text-secondary" />
      </main>
    );
  }

  const orNotice = notice("openrouter");
  const vcNotice = notice("vercel");

  return (
    <main className="min-h-screen flex flex-col">
      <Header />
      <div className="flex-1 px-4 sm:px-6 py-8 sm:py-12">
        <div className="max-w-2xl mx-auto">
          <Link href="/account" className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-text-secondary hover:text-primary transition mb-6">
            <ArrowLeft size={14} /> Account
          </Link>
          <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight mb-2">Connections</h1>
          <p className="text-sm text-text-secondary mb-6">
            Link other accounts to Audityxe. You can disconnect at any time. Tokens are stored encrypted.
          </p>

          {!user ? (
            <div className="glass rounded-card p-6 text-sm">
              <p className="mb-3">Sign in to manage connections.</p>
              <Link href="/login" className="inline-flex items-center rounded-btn bg-primary text-white px-4 py-2 font-semibold">
                Sign in
              </Link>
            </div>
          ) : (
            <div className="space-y-5">
              {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
              {orNotice && <p role="status" className="text-sm text-emerald">OpenRouter: {orNotice}</p>}
              {vcNotice && <p role="status" className="text-sm text-emerald">Vercel: {vcNotice}</p>}

              <section className="glass rounded-card p-4 sm:p-6" aria-labelledby="or-heading">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 id="or-heading" className="font-display font-semibold text-base inline-flex items-center gap-2">
                      <Plug size={16} /> OpenRouter
                    </h2>
                    <p className="text-xs text-text-secondary mt-1">
                      Lets Audityxe use your own OpenRouter account for AI writing. Usage bills to your OpenRouter credits.
                    </p>
                    <p className="text-xs font-mono mt-2">{openrouter === null ? "Checking…" : openrouter ? "Connected" : "Not connected"}</p>
                  </div>
                  {openrouter ? (
                    <button
                      type="button"
                      onClick={() => setConfirm("openrouter")}
                      disabled={busy === "openrouter"}
                      className="min-h-[44px] px-4 rounded-btn border border-border text-sm font-semibold hover:text-primary disabled:opacity-50"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => connect("openrouter")}
                      disabled={busy === "openrouter" || openrouter === null}
                      className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-btn bg-primary text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {busy === "openrouter" && <Loader2 size={14} className="animate-spin" />} Connect
                    </button>
                  )}
                </div>
              </section>

              <section className="glass rounded-card p-4 sm:p-6" aria-labelledby="vc-heading">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 id="vc-heading" className="font-display font-semibold text-base inline-flex items-center gap-2">
                      <Plug size={16} /> Vercel
                    </h2>
                    <p className="text-xs text-text-secondary mt-1">
                      Audits each watched project&apos;s newest production deployment, once per deployment, and alerts you if the score drops.
                    </p>
                  </div>
                  {vercel?.connected ? (
                    <button
                      type="button"
                      onClick={() => setConfirm("vercel")}
                      disabled={busy === "vercel"}
                      className="min-h-[44px] px-4 rounded-btn border border-border text-sm font-semibold hover:text-primary disabled:opacity-50"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => connect("vercel")}
                      disabled={busy === "vercel" || vercel === null}
                      className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-btn bg-primary text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {busy === "vercel" && <Loader2 size={14} className="animate-spin" />} Connect
                    </button>
                  )}
                </div>

                {vercel?.reauthorize && (
                  <p className="text-sm text-amber mt-4">
                    Vercel no longer accepts this connection. Disconnect and connect again.
                  </p>
                )}

                {vercel?.connected && !vercel.reauthorize && (
                  <div className="mt-4">
                    {vercel.projects.length === 0 ? (
                      <p className="text-sm text-text-secondary">No projects found on this Vercel account.</p>
                    ) : (
                      <ul className="space-y-2">
                        {vercel.projects.map((p) => (
                          <li key={p.id} className="flex items-center justify-between gap-3 rounded-btn border border-border px-3 py-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold truncate">{p.name}</p>
                              <p className="text-xs text-text-secondary font-mono truncate">
                                {p.lastScore != null ? `Last score ${p.lastScore.toFixed(1)}` : "No checks yet"}
                                {p.lastCheckedAt ? ` · ${new Date(p.lastCheckedAt).toLocaleDateString()}` : ""}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={p.watch}
                              aria-label={`Check ${p.name} after each deployment`}
                              onClick={() => toggleWatch(p)}
                              className={`min-h-[44px] min-w-[56px] shrink-0 inline-flex items-center rounded-full px-1 transition ${p.watch ? "bg-primary/80 justify-end" : "bg-surface2 border border-border justify-start"}`}
                            >
                              <span className="block h-6 w-6 rounded-full bg-white shadow" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() => load()}
                      className="mt-3 inline-flex items-center gap-1.5 min-h-[44px] text-xs font-mono text-text-secondary hover:text-primary"
                    >
                      <RefreshCw size={12} /> Refresh projects
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      <BottomSheet open={confirm !== null} onClose={() => setConfirm(null)} label="Confirm disconnect">
        <div className="space-y-4">
          <h2 className="font-display font-semibold text-lg">
            Disconnect {confirm === "vercel" ? "Vercel" : "OpenRouter"}?
          </h2>
          <p className="text-sm text-text-secondary">
            {confirm === "vercel"
              ? "Checks stop and the stored token is deleted. Also uninstall the Audityxe integration in your Vercel settings."
              : "Audityxe stops using your OpenRouter key. Your OpenRouter account and its key are not changed."}
          </p>
          <div className="flex gap-3">
            <button type="button" onClick={() => setConfirm(null)} className="flex-1 min-h-[44px] rounded-btn border border-border font-semibold">
              Keep it
            </button>
            <button
              type="button"
              onClick={() => confirm && disconnect(confirm)}
              disabled={busy !== null}
              className="flex-1 min-h-[44px] rounded-btn bg-red-500 text-white font-semibold disabled:opacity-50"
            >
              Disconnect
            </button>
          </div>
        </div>
      </BottomSheet>
      <Footer />
    </main>
  );
}

export default function ConnectionsPage() {
  return (
    <Suspense fallback={null}>
      <ConnectionsInner />
    </Suspense>
  );
}
