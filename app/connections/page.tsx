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
        <div className="max-w-lg mx-auto">
          <Link
            href="/account"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-text-secondary hover:text-primary transition mb-6"
          >
            <ArrowLeft size={14} /> Back to account
          </Link>

          <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight mb-6">Connections</h1>

          {!user ? (
            <div className="glass rounded-card p-5 sm:p-6 mb-5">
              <p className="text-sm mb-3">Sign in to manage your connections.</p>
              <Link
                href="/login?redirect=/connections"
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-btn bg-secondary hover:brightness-110 transition"
              >
                Sign in
              </Link>
            </div>
          ) : (
            <>
              {error && <p role="alert" className="text-xs text-rose mb-4">{error}</p>}
              {orNotice && <p role="status" className="text-xs text-emerald mb-4">OpenRouter: {orNotice}</p>}
              {vcNotice && <p role="status" className="text-xs text-emerald mb-4">Vercel: {vcNotice}</p>}

              {/* OpenRouter */}
              <div className="glass rounded-card p-5 sm:p-6 mb-5">
                <div className="flex items-center gap-2 mb-1">
                  <Plug size={15} className="text-primary" />
                  <h2 className="font-display font-semibold text-sm sm:text-base">OpenRouter</h2>
                </div>
                <p className="text-xs text-text-secondary mb-4">
                  Use your own OpenRouter account for AI writing. Usage bills to your OpenRouter credits.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-text-secondary font-mono">
                    {openrouter === null ? "Checking…" : openrouter ? "Connected" : "Not connected"}
                  </p>
                  {openrouter ? (
                    <button
                      type="button"
                      onClick={() => setConfirm("openrouter")}
                      disabled={busy === "openrouter"}
                      className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg glass text-rose hover:bg-rose/10 transition disabled:opacity-50"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => connect("openrouter")}
                      disabled={busy === "openrouter" || openrouter === null}
                      className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-btn bg-secondary hover:brightness-110 transition disabled:opacity-50"
                    >
                      {busy === "openrouter" && <Loader2 size={13} className="animate-spin" />} Connect
                    </button>
                  )}
                </div>
              </div>

              {/* Vercel */}
              <div className="glass rounded-card p-5 sm:p-6 mb-5">
                <div className="flex items-center gap-2 mb-1">
                  <Plug size={15} className="text-primary" />
                  <h2 className="font-display font-semibold text-sm sm:text-base">Vercel</h2>
                </div>
                <p className="text-xs text-text-secondary mb-4">
                  Audits each watched project&apos;s newest production deployment, once per deployment, and alerts you if the score drops.
                </p>

                {vercel?.reauthorize && (
                  <p className="text-xs text-amber mb-4">
                    Vercel no longer accepts this connection. Disconnect and connect again.
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-text-secondary font-mono">
                    {vercel === null ? "Checking…" : vercel.connected ? "Connected" : "Not connected"}
                  </p>
                  {vercel?.connected ? (
                    <button
                      type="button"
                      onClick={() => setConfirm("vercel")}
                      disabled={busy === "vercel"}
                      className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg glass text-rose hover:bg-rose/10 transition disabled:opacity-50"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => connect("vercel")}
                      disabled={busy === "vercel" || vercel === null}
                      className="shrink-0 whitespace-nowrap flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-btn bg-secondary hover:brightness-110 transition disabled:opacity-50"
                    >
                      {busy === "vercel" && <Loader2 size={13} className="animate-spin" />} Connect
                    </button>
                  )}
                </div>

                {vercel?.connected && !vercel.reauthorize && (
                  <div className="mt-5 pt-4 border-t border-border/60">
                    {vercel.projects.length === 0 ? (
                      <p className="text-xs text-text-secondary">No projects found on this Vercel account.</p>
                    ) : (
                      <ul className="space-y-2">
                        {vercel.projects.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-input border border-border px-3 py-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold truncate">{p.name}</p>
                              <p className="text-xs text-text-secondary font-mono truncate">
                                {p.lastScore != null ? `Last score ${p.lastScore.toFixed(1)}` : "No checks yet"}
                                {p.lastCheckedAt ? ` · ${new Date(p.lastCheckedAt).toLocaleDateString()}` : ""}
                              </p>
                            </div>
                            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer select-none shrink-0">
                              <input
                                type="checkbox"
                                checked={p.watch}
                                onChange={() => toggleWatch(p)}
                                aria-label={`Check ${p.name} after each deployment`}
                                className="accent-primary"
                              />
                              Watch
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() => load()}
                      className="mt-3 inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                    >
                      <RefreshCw size={12} /> Refresh projects
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <BottomSheet open={confirm !== null} onClose={() => setConfirm(null)} label="Confirm disconnect">
        <div className="px-5 pb-5 space-y-4">
          <h2 className="font-display font-semibold text-sm sm:text-base">
            Disconnect {confirm === "vercel" ? "Vercel" : "OpenRouter"}?
          </h2>
          <p className="text-xs text-text-secondary">
            {confirm === "vercel"
              ? "Checks stop and the stored connection is deleted. Also uninstall the Audityxe integration in your Vercel settings."
              : "Audityxe stops using your OpenRouter key. Your OpenRouter account and its key are not changed."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirm(null)}
              className="flex-1 text-xs font-semibold px-4 py-2 rounded-lg glass hover:brightness-110 transition"
            >
              Keep it
            </button>
            <button
              type="button"
              onClick={() => confirm && disconnect(confirm)}
              disabled={busy !== null}
              className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-lg bg-rose text-white hover:brightness-110 transition disabled:opacity-50"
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
