"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { TrendingUp, TrendingDown, Minus, RefreshCw, Globe, Loader2, ExternalLink, ChevronDown } from "lucide-react";
import { fetchJson } from "@/lib/fetch-json";
import type { SiteHistorySummary } from "@/lib/audit-log";

interface HistoryResponse {
  sites: SiteHistorySummary[];
  totalRuns: number;
}

function gradeClasses(grade: string): string {
  if (grade === "A+" || grade === "A") return "bg-emerald/15 text-emerald border-emerald/30";
  if (grade === "B" || grade === "C") return "bg-amber/15 text-amber border-amber/30";
  return "bg-rose/15 text-rose border-rose/30";
}

function scoreColor(score: number): string {
  if (score >= 8) return "text-emerald";
  if (score >= 5) return "text-amber";
  return "text-rose";
}

/** Pure SVG responsive score trend sparkline (0–10 scale, oldest -> newest). */
function ScoreTrendSvg({ points, idPrefix }: { points: { score: number; createdAt: string | null }[]; idPrefix: string }) {
  if (points.length < 2) {
    return (
      <div className="text-[11px] font-mono text-text-secondary py-3">
        Run a second audit to unlock the score trend chart.
      </div>
    );
  }

  const width = 280;
  const height = 74;
  const padX = 14;
  const padY = 10;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const coords = points.map((p, i) => {
    const x = padX + (i / (points.length - 1)) * plotW;
    const y = padY + (1 - Math.max(0, Math.min(10, p.score)) / 10) * plotH;
    return { x, y, ...p };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${height - padY} L${coords[0].x.toFixed(1)},${height - padY} Z`;
  const latestScore = coords[coords.length - 1].score;
  const strokeColor = latestScore >= 8 ? "rgb(var(--color-emerald))" : latestScore >= 5 ? "rgb(var(--color-amber))" : "rgb(var(--color-rose))";

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-20 overflow-visible" role="img" aria-label="Score trend chart">
      <defs>
        <linearGradient id={`grad-${idPrefix}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      {/* Reference gridlines at 5.0 and 10.0 */}
      <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="rgb(var(--color-border))" strokeDasharray="3 3" strokeWidth="1" />
      <line x1={padX} y1={padY + plotH / 2} x2={width - padX} y2={padY + plotH / 2} stroke="rgb(var(--color-border))" strokeDasharray="3 3" strokeWidth="1" />
      <path d={areaPath} fill={`url(#grad-${idPrefix})`} />
      <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      {coords.map((c, idx) => (
        <g key={idx}>
          <circle cx={c.x} cy={c.y} r={idx === coords.length - 1 ? 4 : 2.8} fill={strokeColor}>
            <title>{`${c.score.toFixed(1)}/10${c.createdAt ? ` (${new Date(c.createdAt).toLocaleDateString()})` : ""}`}</title>
          </circle>
        </g>
      ))}
    </svg>
  );
}

export default function MySitesHistory({
  getToken,
  isVerified,
}: {
  getToken: () => Promise<string | null>;
  isVerified: boolean;
}) {
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedHost, setExpandedHost] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const { ok, data: res, error: errMsg } = await fetchJson<HistoryResponse>("/api/account/history", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!ok || !res) throw new Error(errMsg || "Couldn't load hosted score history.");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load score history.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (isVerified) loadHistory();
    else setLoading(false);
  }, [isVerified, loadHistory]);

  if (!isVerified) return null;

  return (
    <div className="glass rounded-card p-5 sm:p-6 mb-5">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <Globe size={16} className="text-primary" />
          <h2 className="text-sm font-semibold">My Sites — Score History</h2>
          {data && data.sites.length > 0 && (
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-surface2 text-text-secondary">
              {data.sites.length} site{data.sites.length === 1 ? "" : "s"} · {data.totalRuns} run{data.totalRuns === 1 ? "" : "s"}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={loadHistory}
          disabled={loading}
          className="text-text-secondary hover:text-primary transition disabled:opacity-40"
          title="Refresh score history"
          aria-label="Refresh score history"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-xs text-text-secondary py-4">
          <Loader2 size={14} className="animate-spin" /> Loading your hosted audit history…
        </div>
      )}

      {error && !loading && <p className="text-xs text-rose">{error}</p>}

      {!loading && !error && data && data.sites.length === 0 && (
        <div className="rounded-xl bg-surface2/50 border border-border/60 p-4 text-center">
          <p className="text-xs text-text-secondary mb-2">
            No hosted audits recorded yet for your account. Run an audit while signed in to track score trends across your sites automatically.
          </p>
          <Link href="/" className="text-xs font-mono text-primary hover:underline">
            Run your first tracked audit →
          </Link>
        </div>
      )}

      {!loading && !error && data && data.sites.length > 0 && (
        <div className="space-y-3">
          {data.sites.map((site) => {
            const isOpen = expandedHost === site.hostname;
            const delta = site.scoreDelta;
            const href = `/?url=${encodeURIComponent(site.url.startsWith("http") ? site.url : `https://${site.url}`)}`;
            return (
              <div key={site.hostname} className="rounded-xl border border-border/80 bg-surface2/40 overflow-hidden">
                <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setExpandedHost(isOpen ? null : site.hostname)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-semibold text-sm truncate">{site.hostname}</span>
                        {site.latestSecurityGrade && (
                          <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full border ${gradeClasses(site.latestSecurityGrade)}`}>
                            Grade {site.latestSecurityGrade}
                          </span>
                        )}
                        {delta !== null && (
                          <span
                            className={`inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-full ${
                              delta > 0
                                ? "bg-emerald/15 text-emerald"
                                : delta < 0
                                  ? "bg-rose/15 text-rose"
                                  : "bg-surface2 text-text-secondary"
                            }`}
                          >
                            {delta > 0 ? <TrendingUp size={10} /> : delta < 0 ? <TrendingDown size={10} /> : <Minus size={10} />}
                            {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-text-secondary mt-0.5">
                        {site.auditCount} audit{site.auditCount === 1 ? "" : "s"}
                        {site.bestScore !== null ? ` · Best ${site.bestScore.toFixed(1)}/10` : ""}
                        {site.latestDate ? ` · Last ${new Date(site.latestDate).toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {site.latestScore !== null && (
                        <span className={`font-display font-bold text-lg ${scoreColor(site.latestScore)}`}>
                          {site.latestScore.toFixed(1)}
                          <span className="text-[11px] font-mono text-text-secondary font-normal">/10</span>
                        </span>
                      )}
                      <ChevronDown size={14} className={`text-text-secondary transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    </div>
                  </button>

                  <Link
                    href={href}
                    className="inline-flex items-center gap-1 text-[11px] font-mono px-2.5 py-1.5 rounded-lg bg-primary/15 text-primary hover:bg-primary/25 transition self-start sm:self-auto shrink-0"
                  >
                    Re-audit <ExternalLink size={11} />
                  </Link>
                </div>

                {/* Inline compact trend sparkline always visible when >= 2 runs */}
                <div className="px-3.5 pb-3">
                  <ScoreTrendSvg points={site.timeline} idPrefix={site.hostname.replace(/[^a-z0-9]/gi, "-")} />
                </div>

                {isOpen && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-border/60 space-y-2.5 text-xs">
                    {site.latestCategories && (
                      <div className="grid grid-cols-3 gap-1.5">
                        {Object.entries(site.latestCategories).map(([key, score]) => (
                          <div key={key} className="rounded-lg bg-bg/60 px-2.5 py-1.5 flex items-center justify-between">
                            <span className="text-text-secondary capitalize">{key}</span>
                            <span className={`font-mono font-semibold ${scoreColor(score)}`}>{score.toFixed(1)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] font-mono text-text-secondary pt-1">
                      <span>Recent runs (newest first):</span>
                      {site.latestFixedCount !== null || site.latestRegressedCount !== null ? (
                        <span>
                          Last diff: {site.latestFixedCount ?? 0} fixed · {site.latestRegressedCount ?? 0} regressed
                        </span>
                      ) : null}
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                      {[...site.timeline]
                        .reverse()
                        .slice(0, 8)
                        .map((pt) => (
                          <div
                            key={pt.id}
                            className="flex items-center justify-between text-[11px] font-mono py-1 px-2 rounded bg-bg/40"
                          >
                            <span className="text-text-secondary">
                              {pt.createdAt ? new Date(pt.createdAt).toLocaleString() : "Saved run"}
                            </span>
                            <span className="flex items-center gap-2">
                              {pt.securityGrade && <span className="text-text-secondary">Grade {pt.securityGrade}</span>}
                              <span className={`font-semibold ${scoreColor(pt.score)}`}>{pt.score.toFixed(1)}/10</span>
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
