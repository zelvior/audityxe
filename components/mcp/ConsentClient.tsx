"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";

type Summary = {
  client_name: string;
  redirect_host: string;
  scope: string;
  resource: string;
};

type Phase = "loading" | "ready" | "error" | "submitting" | "done";

// Consent screen. The sign-in gate sends the user to /login and back here.
// Approval goes through a Bearer-authenticated POST, so no cookie can be used to approve on someone's behalf.
export default function ConsentClient() {
  const { user, loading, getToken } = useAuth();
  const [phase, setPhase] = useState<Phase>("loading");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [params, setParams] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [here, setHere] = useState("/oauth/authorize");

  useEffect(() => {
    setHere(window.location.pathname + window.location.search);
    const search = new URLSearchParams(window.location.search);
    const raw = Object.fromEntries(search);
    setParams(raw);
    fetch(`/api/oauth/authorize/validate?${search.toString()}`, { headers: { accept: "application/json" } })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          setError(body.error_description || "This authorization request is not valid.");
          setPhase("error");
          if (body.redirect) window.location.assign(body.redirect);
          return;
        }
        setSummary(body as Summary);
        setPhase("ready");
      })
      .catch(() => {
        setError("Could not reach Audityxe. Check your connection and try again.");
        setPhase("error");
      });
  }, []);

  async function decide(decision: "approve" | "deny") {
    if (!user) return;
    setPhase("submitting");
    setError(null);
    const token = await getToken();
    const res = await fetch("/api/oauth/authorize/approve", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...params, decision }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.redirect) {
      setError(body.error_description || "Approval failed. Try again.");
      setPhase("ready");
      return;
    }
    setPhase("done");
    window.location.assign(body.redirect);
  }

  if (loading) return <Shell><p className="text-slate-400">Checking your sign-in…</p></Shell>;

  if (!user) {
    return (
      <Shell>
        <h1 className="text-2xl font-bold text-white">Sign in to authorize an MCP client</h1>
        <p className="mt-3 text-slate-300">An AI tool is asking to use your Audityxe account to run audits.</p>
        <a href={`/login?redirect=${encodeURIComponent(here)}`} className="mt-6 inline-block rounded-lg bg-emerald-500 px-5 py-2.5 font-semibold text-slate-950 hover:bg-emerald-400">
          Sign in to continue
        </a>
      </Shell>
    );
  }

  if (phase === "loading") return <Shell><p className="text-slate-400">Checking the request…</p></Shell>;

  if (phase === "error" && !summary) {
    return (
      <Shell>
        <h1 className="text-2xl font-bold text-white">Authorization request not valid</h1>
        <p className="mt-3 text-red-300">{error}</p>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-2xl font-bold text-white">Allow {summary?.client_name}?</h1>
      <p className="mt-3 text-slate-300">
        This tool will be able to run Audityxe discovery tools on your behalf. It will return to <code className="text-emerald-300">{summary?.redirect_host}</code>.
      </p>
      <ul className="mt-4 list-disc pl-5 text-sm text-slate-400">
        <li>Scope: <code>{summary?.scope}</code></li>
        <li>Resource: <code>{summary?.resource}</code></li>
        <li>You can revoke access at any time by signing out of the MCP client or asking Audityxe support.</li>
      </ul>
      {error && <p className="mt-4 text-red-300">{error}</p>}
      <div className="mt-6 flex gap-3">
        <button disabled={phase !== "ready"} onClick={() => decide("approve")} className="rounded-lg bg-emerald-500 px-5 py-2.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
          Allow
        </button>
        <button disabled={phase !== "ready"} onClick={() => decide("deny")} className="rounded-lg border border-slate-600 px-5 py-2.5 font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50">
          Deny
        </button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-xl px-6 py-16">{children}</main>;
}
