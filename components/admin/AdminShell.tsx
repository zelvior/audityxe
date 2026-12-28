"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, type LucideIcon } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PasswordInput from "@/components/PasswordInput";
import { useAuth } from "@/context/AuthContext";

export interface ApiResult<T = any> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}
export type AdminApi = <T = any>(url: string, init?: { method?: string; body?: unknown }) => Promise<ApiResult<T>>;

/** One entry in the unified admin panel. Every section lives at /admin?section=<id>. */
export interface AdminSection {
  id: string;
  label: string;
  icon: LucideIcon;
  title: string;
  subtitle?: string;
}

interface AdminCtxValue {
  api: AdminApi;
  getToken: () => Promise<string | null>;
  password: string;
}
const Ctx = createContext<AdminCtxValue | null>(null);

function useCtx(): AdminCtxValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("Admin sections must be rendered inside <AdminShell>");
  return v;
}
export const useAdminApi = () => useCtx().api;
/** Token getter and the admin password for sections that build their own requests. */
export const useAdminSession = () => {
  const { getToken, password } = useCtx();
  return { getToken, password };
};

// Kept at module level so moving between admin sections (client-side navigation) doesn't ask
// for the password again. It never touches storage and vanishes on a full reload or tab close.
let rememberedPassword = "";

/**
 * The single admin gate for the whole panel. Verified Firebase session, an email on the
 * ADMIN_EMAILS allowlist, and the admin password. The server enforces the same checks on every
 * /api/admin/* route. The password is asked once per visit, not once per page.
 */
export default function AdminShell({
  sections,
  activeId,
  children,
}: {
  sections: readonly AdminSection[];
  activeId: string;
  children: React.ReactNode;
}) {
  const { user, loading, getToken } = useAuth();
  const router = useRouter();
  const [phase, setPhase] = useState<"checking" | "password" | "denied" | "ready">("checking");
  const [denyMsg, setDenyMsg] = useState("");
  const [pwInput, setPwInput] = useState("");
  const [pwError, setPwError] = useState("");
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef(rememberedPassword);

  useEffect(() => {
    if (!loading && !user) router.replace("/login?redirect=/admin");
  }, [loading, user, router]);

  const api: AdminApi = useCallback(
    async (url, init) => {
      const token = await getToken();
      try {
        const res = await fetch(url, {
          method: init?.method || "GET",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), "x-admin-password": passwordRef.current },
          body: init?.body === undefined ? undefined : JSON.stringify(init.body),
        });
        const data = await res.json().catch(() => null);
        return { ok: res.ok, status: res.status, data, error: res.ok ? null : data?.error || `Request failed (${res.status})` };
      } catch {
        return { ok: false, status: 0, data: null, error: "Network error — check your connection." };
      }
    },
    [getToken]
  );

  const tryEnter = useCallback(
    async (password: string) => {
      passwordRef.current = password;
      const r = await api("/api/admin/session");
      if (r.ok) {
        rememberedPassword = password;
        setPhase("ready");
        return true;
      }
      if (r.data?.code === "NOT_ADMIN") {
        setDenyMsg(`Signed in as ${user?.email || "unknown"} — this address isn't in ADMIN_EMAILS.`);
        setPhase("denied");
      } else if (r.status === 403 || r.status === 429) {
        setPwError(password ? r.error || "Incorrect admin password." : "");
        setPhase("password");
      } else {
        setDenyMsg(r.error || "Couldn't verify your admin access.");
        setPhase("denied");
      }
      return false;
    },
    [api, user?.email]
  );

  useEffect(() => {
    if (loading || !user || phase !== "checking") return;
    tryEnter(passwordRef.current);
  }, [loading, user, phase, tryEnter]);

  if (loading || !user || phase === "checking") {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <Loader2 size={22} className="animate-spin text-text-secondary" />
      </main>
    );
  }

  if (phase === "denied") {
    return (
      <main className="min-h-screen flex items-center justify-center px-4">
        <div className="glass rounded-card p-6 max-w-sm text-center">
          <p className="text-sm font-semibold mb-2 text-rose">Admin access denied</p>
          <p className="text-xs text-text-secondary">{denyMsg}</p>
        </div>
      </main>
    );
  }

  if (phase === "password") {
    return (
      <>
        <Header />
        <main className="min-h-screen flex items-center justify-center px-4">
          <form
            className="glass rounded-card p-6 w-full max-w-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!pwInput.trim() || busy) return;
              setBusy(true);
              setPwError("");
              await tryEnter(pwInput);
              setBusy(false);
            }}
          >
            <label htmlFor="admin-pw" className="text-sm font-semibold mb-3 block">
              Admin password required
            </label>
            <PasswordInput
              id="admin-pw"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              placeholder="Password"
              autoFocus
              className="w-full rounded-card bg-[rgb(var(--color-text-primary)/0.045)] border border-border px-3 py-2 text-sm mb-3 focus:outline-none focus:border-primary/50"
              disabled={busy}
            />
            {pwError && <p role="alert" className="text-xs text-rose mb-3">{pwError}</p>}
            <button type="submit" disabled={busy || !pwInput.trim()} className="w-full py-2 rounded-card bg-primary text-white text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2">
              {busy ? <Loader2 size={14} className="animate-spin" /> : "Continue"}
            </button>
          </form>
        </main>
        <Footer />
      </>
    );
  }

  const active = sections.find((s) => s.id === activeId) ?? sections[0];
  return (
    <Ctx.Provider value={{ api, getToken, password: passwordRef.current }}>
      <Header />
      <main className="min-h-screen pt-24 pb-20 px-4">
        <div className="max-w-6xl mx-auto">
          <nav aria-label="Admin sections" className="flex gap-1.5 overflow-x-auto pb-2 mb-6 -mx-1 px-1">
            {sections.map(({ id, label, icon: Icon }) => {
              const current = id === active.id;
              return (
                <Link
                  key={id}
                  href={`/admin?section=${id}`}
                  scroll={false}
                  aria-current={current ? "page" : undefined}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-btn text-xs font-semibold border transition ${current ? "bg-primary/10 border-primary/40 text-primary" : "border-border text-text-secondary hover:text-text-primary hover:border-[rgb(var(--color-text-primary)/0.25)]"}`}
                >
                  <Icon size={13} /> {label}
                </Link>
              );
            })}
          </nav>
          <h1 className="font-display font-bold text-2xl mb-1">{active.title}</h1>
          {active.subtitle && <p className="text-sm text-text-secondary mb-6">{active.subtitle}</p>}
          {children}
        </div>
      </main>
      <Footer />
    </Ctx.Provider>
  );
}
