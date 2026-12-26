"use client";

import { useCallback, useEffect, useState } from "react";

const ENDPOINT = "/api/mcp";
const STATUS = "/api/mcp/status";
const REFRESH_MS = 60_000;
const PROBE_TIMEOUT_MS = 8000;

type Probe =
  | { state: "checking" }
  | { state: "up"; latencyMs: number; tools: number; version: string | null; checkedAt: string }
  | { state: "auth"; status: number; latencyMs: number; checkedAt: string }
  | { state: "down"; error: string; checkedAt: string };

type Pkg =
  | { state: "checking" }
  | { state: "published"; version: string | null }
  | { state: "unknown" };

class HttpStatusError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`);
  }
}

async function rpc(method: string, params: unknown, id: number) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpStatusError(res.status);
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? "JSON-RPC error");
  return body.result as any;
}

/** Real end-to-end check from the visitor's browser: a JSON-RPC handshake and a tool listing over HTTP. */
async function probeEndpoint(): Promise<Probe> {
  const started = performance.now();
  try {
    const init = await rpc(
      "initialize",
      { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "audityxe-status-page", version: "1.0.0" } },
      1
    );
    const latencyMs = Math.round(performance.now() - started);
    const list = await rpc("tools/list", {}, 2);
    return {
      state: "up",
      latencyMs,
      tools: Array.isArray(list?.tools) ? list.tools.length : 0,
      version: init?.serverInfo?.version ?? null,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    // 401/403 means the server answered and enforces auth: it is reachable, not down.
    if (err instanceof HttpStatusError && (err.status === 401 || err.status === 403)) {
      return {
        state: "auth",
        status: err.status,
        latencyMs: Math.round(performance.now() - started),
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      state: "down",
      error: err instanceof Error ? err.message : "Request failed",
      checkedAt: new Date().toISOString(),
    };
  }
}

async function loadPackage(): Promise<Pkg> {
  try {
    const res = await fetch(STATUS, { cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    if (!res.ok) return { state: "unknown" };
    const data = (await res.json()) as { githubPackage?: { published: boolean; latestVersion: string | null } };
    const gp = data.githubPackage;
    if (!gp) return { state: "unknown" };
    return gp.published ? { state: "published", version: gp.latestVersion } : { state: "unknown" };
  } catch {
    return { state: "unknown" };
  }
}

function Dot({ tone }: { tone: "ok" | "warn" | "bad" | "idle" }) {
  const color = { ok: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-red-500", idle: "bg-text-secondary" }[tone];
  return <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} />;
}

export default function McpLiveStatus() {
  const [probe, setProbe] = useState<Probe>({ state: "checking" });
  const [pkg, setPkg] = useState<Pkg>({ state: "checking" });

  const refresh = useCallback(async () => {
    setProbe({ state: "checking" });
    const [p, k] = await Promise.all([probeEndpoint(), loadPackage()]);
    setProbe(p);
    setPkg(k);
  }, []);

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const endpointLine =
    probe.state === "checking"
      ? { tone: "idle" as const, text: "Checking the hosted endpoint…" }
      : probe.state === "up"
        ? { tone: "ok" as const, text: `Hosted endpoint is live · ${probe.latencyMs} ms · ${probe.tools} tools` }
        : probe.state === "auth"
          ? { tone: "ok" as const, text: `Hosted endpoint is reachable and requires an API key (HTTP ${probe.status}) · ${probe.latencyMs} ms` }
          : { tone: "bad" as const, text: `Hosted endpoint is unreachable (${probe.error})` };

  const npmLine =
    pkg.state === "checking"
      ? { tone: "idle" as const, text: "Checking the package…" }
      : pkg.state === "published"
        ? { tone: "ok" as const, text: `Package @zelvior/audityxe-mcp is published to GitHub Packages${pkg.version ? ` (v${pkg.version})` : ""}` }
        : { tone: "idle" as const, text: "Package status unavailable right now." };

  const checkedAt = probe.state === "checking" ? null : new Date(probe.checkedAt).toLocaleTimeString();

  return (
    <section aria-labelledby="live-status" className="glass rounded-card p-4 sm:p-5 mb-10">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 id="live-status" className="font-display font-semibold text-lg">
          Live status
        </h2>
        <button
          type="button"
          onClick={refresh}
          className="text-xs font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
        >
          Check again
        </button>
      </div>
      <ul className="space-y-2 text-sm" aria-live="polite">
        <li className="flex items-start gap-2">
          <Dot tone={endpointLine.tone} />
          <span>{endpointLine.text}</span>
        </li>
        <li className="flex items-start gap-2">
          <Dot tone={npmLine.tone} />
          <span>{npmLine.text}</span>
        </li>
        <li className="flex items-start gap-2 text-text-secondary">
          <Dot tone="idle" />
          <span>Your local server runs on your machine, so this page cannot test it. To confirm it is connected, run claude mcp list in Claude Code, or ask your agent to audit a URL.</span>
        </li>
      </ul>
      {checkedAt && <p className="text-xs text-text-secondary mt-3">Last checked {checkedAt}. Refreshes every minute.</p>}
    </section>
  );
}
