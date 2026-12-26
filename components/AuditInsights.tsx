"use client";

import { useEffect, useMemo, useState } from "react";
import { AuditResult } from "@/lib/types";
import { buildHistory, sparklinePath, ScorePoint } from "@/lib/score-history";
import { mapFindingsToCompliance } from "@/lib/compliance-map";
import { ReadinessResult } from "@/lib/agent-readiness";
import { fetchJson } from "@/lib/fetch-json";

const HISTORY_KEY = "audityxe_score_history";
const MAX_HISTORY_HOSTS = 25;
const MAX_POINTS_PER_HOST = 60;

type HistoryStore = Record<string, ScorePoint[]>;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function readHistory(): HistoryStore {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as HistoryStore) : {};
  } catch {
    return {};
  }
}

/**
 * Score history lives only in this browser (localStorage). It is never sent to or stored
 * on the server, which keeps Audityxe's zero-retention policy for audit results intact.
 */
function ScoreHistoryPanel({ result }: { result: AuditResult }) {
  const host = hostOf(result.url);
  const [points, setPoints] = useState<ScorePoint[]>([]);

  useEffect(() => {
    if (!host) return;
    const store = readHistory();
    const existing = store[host] ?? [];
    const next = [...existing, { at: new Date().toISOString(), score: result.overall }].slice(-MAX_POINTS_PER_HOST);
    store[host] = next;
    const keys = Object.keys(store);
    if (keys.length > MAX_HISTORY_HOSTS) for (const k of keys.slice(0, keys.length - MAX_HISTORY_HOSTS)) delete store[k];
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(store));
    } catch {
      /* storage full or disabled: show the in-memory history only */
    }
    setPoints(next);
  }, [host, result]);

  const summary = useMemo(() => buildHistory(points), [points]);
  if (!host || summary.points.length < 2) {
    return (
      <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
        <div className="glass rounded-card p-5 border border-border">
          <h3 className="font-display font-semibold text-base">Score history</h3>
          <p className="text-xs text-text-secondary mt-1">
            Run this site again on another day to start a trend. History is stored only in this browser.
          </p>
        </div>
      </section>
    );
  }

  const trendLabel = summary.trend === "up" ? "Improving" : summary.trend === "down" ? "Declining" : "Stable";
  return (
    <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
      <div className="glass rounded-card p-5 border border-border">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-display font-semibold text-base">Score history</h3>
          <span className="text-xs font-mono text-text-secondary">
            {trendLabel} · {summary.delta > 0 ? "+" : ""}
            {summary.delta.toFixed(1)} since {summary.points.length} audits
          </span>
        </div>
        <svg viewBox="0 0 240 60" className="w-full h-16" role="img" aria-label={`Score history for ${host}`} preserveAspectRatio="none">
          <path d={sparklinePath(summary.points.map((p) => p.score))} fill="none" stroke="currentColor" strokeWidth={2} className="text-primary" />
        </svg>
        <p className="text-[11px] text-text-secondary mt-2">Local to this browser. Clearing site data removes it.</p>
      </div>
    </section>
  );
}

function ReadinessPanel({ url }: { url: string }) {
  // Opt-in: each check makes up to eight outbound requests to the audited site, so it runs
  // only when the user asks for it, not on every page view.
  const [state, setState] = useState<{ status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; readiness: ReadinessResult }>({ status: "idle" });

  useEffect(() => {
    setState({ status: "idle" });
  }, [url]);

  const run = () => {
    setState({ status: "loading" });
    fetchJson<{ readiness: ReadinessResult }>(`/api/readiness?url=${encodeURIComponent(url)}`).then((res) => {
      if (res.ok && res.data?.readiness) setState({ status: "ready", readiness: res.data.readiness });
      else setState({ status: "error", message: res.error || "Readiness check unavailable right now." });
    });
  };

  return (
    <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
      <div className="glass rounded-card p-5 border border-border">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-display font-semibold text-base">Agent readiness</h3>
          {state.status === "ready" && (
            <span className="text-xs font-mono text-text-secondary">
              {state.readiness.score}/{state.readiness.max} · {state.readiness.level}
            </span>
          )}
        </div>
        {state.status === "idle" && (
          <button type="button" onClick={run} className="text-xs font-semibold px-3 py-1.5 rounded-full border border-border hover:border-primary/50">
            Check how AI agents see this site
          </button>
        )}
        {state.status === "loading" && <p className="text-xs text-text-secondary">Checking robots.txt, llms.txt, sitemap, and structured data…</p>}
        {state.status === "error" && <p className="text-xs text-rose">{state.message}</p>}
        {state.status === "ready" && (
          <>
            <ul className="space-y-1.5">
              {state.readiness.checks.map((c) => (
                <li key={c.id} className="text-sm flex items-start gap-2">
                  <span className={c.passed ? "text-emerald" : "text-text-secondary"} aria-hidden="true">
                    {c.passed ? "✓" : "○"}
                  </span>
                  <span>
                    <span className="font-medium">{c.label}</span>
                    <span className="text-text-secondary text-xs"> — {c.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4">
              <p className="text-xs font-semibold mb-1">AI crawler access (robots.txt)</p>
              <p className="text-xs text-text-secondary font-mono">
                {Object.entries(state.readiness.crawlers)
                  .map(([bot, access]) => `${bot}: ${access}`)
                  .join(" · ")}
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function CompliancePanel({ result }: { result: AuditResult }) {
  const controls = useMemo(
    () => mapFindingsToCompliance(result.modules.flatMap((m) => m.findings).map((f) => ({ label: f.label, status: f.status }))),
    [result]
  );
  return (
    <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
      <div className="glass rounded-card p-5 border border-border">
        <h3 className="font-display font-semibold text-base">Compliance indicators</h3>
        <p className="text-xs text-text-secondary mt-1 mb-3">
          Automated indicators mapped to WCAG 2.2, OWASP ASVS, and GDPR/ePrivacy controls. A pass means no automated problem was found for that control. It is not a certification. Have a qualified person review before you make any compliance claim.
        </p>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-text-secondary">
              <th className="py-1.5 pr-2 font-medium">Framework</th>
              <th className="py-1.5 pr-2 font-medium">Control</th>
              <th className="py-1.5 pr-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {controls.map((c) => (
              <tr key={`${c.framework}-${c.control}`} className="border-t border-border align-top">
                <td className="py-1.5 pr-2 text-text-secondary">{c.framework}</td>
                <td className="py-1.5 pr-2">
                  <span className="font-mono">{c.control}</span> {c.title}
                </td>
                <td className="py-1.5 pr-2 font-mono">
                  <span className={c.status === "pass" ? "text-emerald" : c.status === "fail" ? "text-rose" : "text-text-secondary"}>
                    {c.status === "pass" ? "No issue found" : c.status === "fail" ? "Issue found" : "Not assessed"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function AuditInsights({ result }: { result: AuditResult }) {
  return (
    <>
      <ScoreHistoryPanel result={result} />
      <ReadinessPanel url={result.url} />
      <CompliancePanel result={result} />
    </>
  );
}
