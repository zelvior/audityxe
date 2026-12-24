"use client";

import { motion } from "framer-motion";
import { ArrowUpRight, ArrowDownRight, Minus, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import { AuditDiffResult } from "@/lib/audit-diff";

interface ReauditDiffCardProps {
  diff: AuditDiffResult;
  onDismiss?: () => void;
}

export default function ReauditDiffCard({ diff, onDismiss }: ReauditDiffCardProps) {
  const improved = diff.overallDelta > 0;
  const declined = diff.overallDelta < 0;

  return (
    <section className="px-4 sm:px-6 pb-6">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-4xl mx-auto glass rounded-card p-5 sm:p-6 border border-primary/30"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <RefreshCw size={15} />
            </div>
            <div>
              <h3 className="font-display font-semibold text-base sm:text-lg">What Changed? (Re-Audit Comparison)</h3>
              <p className="text-xs text-text-secondary">
                Compared {diff.urlBefore} ({diff.overallBefore.toFixed(1)}/10) → {diff.urlAfter} ({diff.overallAfter.toFixed(1)}/10)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 text-xs font-mono font-semibold px-2.5 py-1 rounded-full ${
                improved
                  ? "bg-emerald/15 text-emerald"
                  : declined
                    ? "bg-rose/15 text-rose"
                    : "bg-surface2 text-text-secondary"
              }`}
            >
              {improved ? <ArrowUpRight size={14} /> : declined ? <ArrowDownRight size={14} /> : <Minus size={14} />}
              {diff.overallDelta > 0 ? `+${diff.overallDelta.toFixed(1)}` : diff.overallDelta.toFixed(1)} pts
            </span>
            {(diff.securityGradeBefore || diff.securityGradeAfter) && (
              <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-surface2 border border-border text-text-secondary">
                Grade: {diff.securityGradeBefore ?? "n/a"} → <strong className="text-text-primary">{diff.securityGradeAfter ?? "n/a"}</strong>
              </span>
            )}
            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="text-xs font-mono text-text-secondary hover:text-text-primary px-2 py-1"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>

        {/* Category deltas */}
        {diff.categories.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
            {diff.categories.map((c) => (
              <div key={c.key} className="rounded-lg bg-surface2/60 border border-border/60 px-3 py-2 flex items-center justify-between text-xs">
                <span className="text-text-secondary truncate">{c.label}</span>
                <span
                  className={`font-mono font-semibold shrink-0 ml-2 ${
                    c.delta > 0 ? "text-emerald" : c.delta < 0 ? "text-rose" : "text-text-secondary"
                  }`}
                >
                  {c.delta > 0 ? `+${c.delta.toFixed(1)}` : c.delta.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Summary counters + Fixed / Regressed lists */}
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-emerald/25 bg-emerald/5 p-3.5">
            <p className="text-xs font-mono font-semibold text-emerald flex items-center gap-1.5 mb-2">
              <CheckCircle2 size={14} /> Newly Fixed ({diff.fixedCount})
            </p>
            {diff.fixed.length === 0 ? (
              <p className="text-xs text-text-secondary">No previously failing checks were resolved in this run.</p>
            ) : (
              <ul className="space-y-1.5">
                {diff.fixed.slice(0, 8).map((item, i) => (
                  <li key={i} className="text-xs text-text-primary flex items-start gap-1.5">
                    <span className="text-emerald mt-0.5">✓</span>
                    <span>
                      <span className="text-text-secondary">[{item.moduleLabel}]</span> {item.label}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-rose/25 bg-rose/5 p-3.5">
            <p className="text-xs font-mono font-semibold text-rose flex items-center gap-1.5 mb-2">
              <AlertTriangle size={14} /> Regressions ({diff.regressionCount})
            </p>
            {diff.regressed.length === 0 ? (
              <p className="text-xs text-text-secondary">Zero regressions detected between runs.</p>
            ) : (
              <ul className="space-y-1.5">
                {diff.regressed.slice(0, 8).map((item, i) => (
                  <li key={i} className="text-xs text-text-primary flex items-start gap-1.5">
                    <span className="text-rose mt-0.5">✗</span>
                    <span>
                      <span className="text-text-secondary">[{item.moduleLabel}]</span> {item.label}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {diff.stillFailing.length > 0 && (
          <p className="text-[11px] font-mono text-text-secondary mt-3">
            {diff.stillFailing.length} previously reported issue{diff.stillFailing.length === 1 ? " remains" : "s remain"} open — copy the AI Fix Prompt to tackle the remaining items.
          </p>
        )}
      </motion.div>
    </section>
  );
}
