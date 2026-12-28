"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Check, TrendingUp, Sparkles } from "lucide-react";
import { AuditResult, FixItem } from "@/lib/types";
import { buildAiFixPrompt, estimateFixScoreGain } from "@/lib/ai-fix-prompt";
import { prioritizeFixes } from "@/lib/fix-priority";

export function cleanSnippetForCopy(snippet: string): string {
  const lines = snippet.split("\n");
  const filtered = lines.filter((line) => !/^\s*\/\/\s*(?:Remove|Replace|Add)\s/i.test(line));
  return (filtered.length > 0 ? filtered : lines).join("\n").trim();
}

function renderHighlightedLine(line: string) {
  const trimmed = line.trim();
  if (trimmed.startsWith("//")) {
    return <span className="text-text-secondary/60 italic">{line}</span>;
  }
  if (trimmed.startsWith("+")) {
    return <span className="text-emerald">{line}</span>;
  }
  if (trimmed.startsWith("-")) {
    return <span className="text-rose">{line}</span>;
  }
  return <span>{line}</span>;
}

function categoryColor(category: string) {
  switch (category) {
    case "Security":
      return "bg-rose/15 text-rose";
    case "SEO":
      return "bg-primary/15 text-primary";
    case "UI/UX":
      return "bg-amber/15 text-amber";
    case "CRO":
      return "bg-emerald/15 text-emerald";
    default:
      return "bg-surface2 text-text-secondary";
  }
}

export interface DiffFixesProps {
  result: AuditResult;
  completedFixIds?: string[];
  onToggleFixComplete?: (id: string) => void;
}

export default function DiffFixes({
  result,
  completedFixIds,
  onToggleFixComplete,
}: DiffFixesProps) {
  const [internalCompleted, setInternalCompleted] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedRemainingPrompt, setCopiedRemainingPrompt] = useState(false);

  const completed = completedFixIds ?? internalCompleted;
  const isControlled = typeof onToggleFixComplete === "function";

  const toggleComplete = (id: string) => {
    if (isControlled) {
      onToggleFixComplete(id);
    } else {
      setInternalCompleted((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    }
  };

  const handleCopy = async (fix: FixItem) => {
    const cleaned = cleanSnippetForCopy(fix.snippet || fix.fix);
    try {
      await navigator.clipboard.writeText(cleaned);
      setCopiedId(fix.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      /* ignore */
    }
  };

  const handleCopyRemainingPrompt = async () => {
    try {
      const prompt = buildAiFixPrompt(result, { completedFixIds: completed });
      await navigator.clipboard.writeText(prompt);
      setCopiedRemainingPrompt(true);
      setTimeout(() => setCopiedRemainingPrompt(false), 2000);
    } catch {
      /* ignore */
    }
  };

  if (!result.fixes || result.fixes.length === 0) return null;

  const remainingFixes = result.fixes.filter((f) => !completed.includes(f.id));
  const realizedGain = result.fixes
    .filter((f) => completed.includes(f.id))
    .reduce((sum, f) => sum + estimateFixScoreGain(f, result), 0);
  const remainingGain = remainingFixes.reduce((sum, f) => sum + estimateFixScoreGain(f, result), 0);
  const progressPct = Math.round((completed.length / result.fixes.length) * 100);

  return (
    <section className="px-4 sm:px-6 py-8 sm:py-10">
      <div className="max-w-4xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
          <div>
            <h2 className="font-display font-bold text-xl sm:text-2xl mb-1">
              Priority Fixes &amp; <span className="hand-underline">Impact Estimator</span>
            </h2>
            <p className="text-xs sm:text-sm text-text-secondary">
              Check off each fix as you ship it to track your estimated score gain.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyRemainingPrompt}
            className="inline-flex items-center gap-1.5 text-xs font-mono px-3 py-1.5 rounded-lg bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 transition font-semibold self-start sm:self-auto"
          >
            {copiedRemainingPrompt ? <Check size={13} /> : <Sparkles size={13} />}
            {copiedRemainingPrompt
              ? "Copied Remaining!"
              : remainingFixes.length > 0
                ? `Copy ${remainingFixes.length} Remaining as AI Prompt`
                : "Copy Audit Summary Prompt"}
          </button>
        </div>

        {remainingFixes.length > 0 && (
          <div className="glass rounded-card p-4 mb-5" aria-labelledby="fix-first-heading">
            <h3 id="fix-first-heading" className="font-display font-semibold text-base mb-1">
              Fix these first
            </h3>
            <p className="text-xs text-text-secondary mb-3">
              Ordered by the weakest area of your score. Start at the top.
            </p>
            <ol className="space-y-2">
              {prioritizeFixes(remainingFixes, result.categories || [], 3).map((row, i) => (
                <li key={row.fix.id} className="flex gap-3 items-start">
                  <span className="shrink-0 w-6 h-6 rounded-full bg-primary/15 text-primary font-mono text-xs font-bold inline-flex items-center justify-center">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {row.fix.target}
                      <span className="ml-2 text-[11px] font-mono text-text-secondary">
                        {row.categoryLabel}
                        {row.categoryScore != null ? ` · ${row.categoryScore.toFixed(1)}/10` : ""}
                      </span>
                    </p>
                    <p className="text-xs text-text-secondary">{row.fix.problem}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Interactive Fix Checklist & Estimated Impact Bar */}
        <div className="glass rounded-card p-4 mb-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="font-semibold text-text-primary">
                Checklist: {completed.length} of {result.fixes.length} completed
              </span>
              <span className="text-text-secondary">({progressPct}%)</span>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono">
              {realizedGain > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-emerald/15 text-emerald border border-emerald/25">
                  Realized gain: +{realizedGain.toFixed(1)} pts
                </span>
              )}
              {remainingGain > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/25">
                  Potential remaining: +{remainingGain.toFixed(1)} pts
                </span>
              )}
            </div>
          </div>
          <div className="h-2 rounded-full bg-surface2 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-4">
          {result.fixes.map((fix, i) => {
            const isDone = completed.includes(fix.id);
            const estGain = estimateFixScoreGain(fix, result);
            return (
              <motion.div
                key={fix.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: i * 0.04 }}
                className={`glass rounded-card p-4 sm:p-5 transition ${
                  isDone ? "border-emerald/35 bg-emerald/[0.03]" : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isDone}
                      aria-label={`Mark fix "${fix.target}" as completed`}
                      onClick={() => toggleComplete(fix.id)}
                      className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                        isDone
                          ? "bg-emerald border-emerald text-black"
                          : "border-border bg-surface2 hover:border-emerald/60"
                      }`}
                    >
                      {isDone && <Check size={13} strokeWidth={3} />}
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full ${categoryColor(fix.category)}`}>
                          {fix.category}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-emerald/10 text-emerald border border-emerald/25">
                          <TrendingUp size={10} /> Est. +{estGain.toFixed(1)} pts
                        </span>
                        {isDone && (
                          <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-emerald/20 text-emerald">
                            DONE
                          </span>
                        )}
                      </div>
                      <h3
                        className={`font-display font-semibold text-sm sm:text-base mt-1 break-words ${
                          isDone ? "line-through text-text-secondary" : ""
                        }`}
                      >
                        {fix.target}
                      </h3>
                    </div>
                  </div>
                </div>

                <div className="pl-7 space-y-2 text-xs sm:text-sm">
                  <p className="text-rose/90">
                    <span className="font-mono text-[11px] uppercase mr-1.5">Issue:</span>
                    {fix.problem}
                  </p>
                  <p className="text-text-secondary">
                    <span className="font-mono text-[11px] uppercase mr-1.5">Evidence:</span>
                    {fix.evidence}
                  </p>
                  <p className="text-text-primary">
                    <span className="font-mono text-[11px] uppercase text-emerald mr-1.5">Fix:</span>
                    {fix.fix}
                  </p>

                  {fix.snippet && (
                    <div className="mt-2.5 rounded-lg bg-bg/80 border border-border overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/60 text-[10px] font-mono text-text-secondary">
                        <span>{fix.language || "fix snippet"}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(fix)}
                          className="hover:text-primary transition inline-flex items-center gap-1"
                        >
                          {copiedId === fix.id ? <Check size={11} className="text-emerald" /> : null}
                          {copiedId === fix.id ? "Copied" : "Copy snippet"}
                        </button>
                      </div>
                      <pre className="p-3 text-[11px] sm:text-xs font-mono overflow-x-auto leading-relaxed">
                        {fix.snippet.split("\n").map((line, idx) => (
                          <div key={idx}>{renderHighlightedLine(line)}</div>
                        ))}
                      </pre>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
