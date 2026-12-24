"use client";

import { AlertOctagon, AlertTriangle, CheckCircle2, HelpCircle, Layers, Sparkles, Check } from "lucide-react";
import { AuditResult } from "@/lib/types";
import { buildAiFixPrompt, estimateFixScoreGain } from "@/lib/ai-fix-prompt";
import { useState } from "react";

export type FindingFilter = "all" | "critical" | "warnings" | "passes" | "unverified";

export function countReportFindings(result: AuditResult) {
  let critical = 0;
  let warnings = 0;
  let passes = 0;
  let unverified = 0;
  for (const mod of result.modules || []) {
    for (const f of mod.findings || []) {
      if (f.unverifiable) {
        unverified++;
      } else if (f.status === "fail") {
        critical++;
      } else if (f.status === "warn" || f.status === "warning") {
        warnings++;
      } else {
        passes++;
      }
    }
  }
  return {
    all: critical + warnings + passes + unverified,
    critical,
    warnings,
    passes,
    unverified,
  };
}

interface ReportFilterBarProps {
  result: AuditResult;
  activeFilter: FindingFilter;
  onFilterChange: (filter: FindingFilter) => void;
  completedFixIds: string[];
}

export default function ReportFilterBar({
  result,
  activeFilter,
  onFilterChange,
  completedFixIds,
}: ReportFilterBarProps) {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const counts = countReportFindings(result);

  const totalEstimatedGain = result.fixes
    .filter((f) => !completedFixIds.includes(f.id))
    .reduce((sum, f) => sum + estimateFixScoreGain(f, result), 0);
  const realizedGain = result.fixes
    .filter((f) => completedFixIds.includes(f.id))
    .reduce((sum, f) => sum + estimateFixScoreGain(f, result), 0);

  async function handleCopyPrompt() {
    try {
      const prompt = buildAiFixPrompt(result, { completedFixIds });
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2200);
    } catch {
      /* ignore */
    }
  }

  const pills: { id: FindingFilter; label: string; count: number; icon: typeof Layers; activeClass: string }[] = [
    { id: "all", label: "All", count: counts.all, icon: Layers, activeClass: "bg-primary text-white border-primary" },
    {
      id: "critical",
      label: "Critical",
      count: counts.critical,
      icon: AlertOctagon,
      activeClass: "bg-rose text-white border-rose",
    },
    {
      id: "warnings",
      label: "Warnings",
      count: counts.warnings,
      icon: AlertTriangle,
      activeClass: "bg-amber text-black border-amber",
    },
    {
      id: "passes",
      label: "Passes",
      count: counts.passes,
      icon: CheckCircle2,
      activeClass: "bg-emerald text-black border-emerald",
    },
    {
      id: "unverified",
      label: "Unverified",
      count: counts.unverified,
      icon: HelpCircle,
      activeClass: "bg-text-primary text-bg border-text-primary",
    },
  ];

  return (
    <section className="px-4 sm:px-6 pt-2 pb-4">
      <div className="max-w-4xl mx-auto glass rounded-card p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter report findings by status and severity">
          {pills.map((p) => {
            const Icon = p.icon;
            const active = activeFilter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onFilterChange(p.id)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 text-xs font-mono px-2.5 py-1.5 rounded-full border transition ${
                  active
                    ? p.activeClass
                    : "bg-surface2 text-text-secondary border-border hover:text-text-primary hover:border-text-secondary/40"
                }`}
              >
                <Icon size={12} />
                <span>{p.label}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${active ? "bg-black/20" : "bg-bg/60"}`}>
                  {p.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {result.fixes.length > 0 && (
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1.5 rounded-full bg-emerald/10 text-emerald border border-emerald/25"
              title="Estimated overall score impact from checking off priority fixes"
            >
              <Check size={12} />
              {completedFixIds.length}/{result.fixes.length} fixes ·{" "}
              {realizedGain > 0 ? `+${realizedGain.toFixed(1)} pts done` : ""}
              {realizedGain > 0 && totalEstimatedGain > 0 ? " · " : ""}
              {totalEstimatedGain > 0 ? `Est. +${totalEstimatedGain.toFixed(1)} pts left` : realizedGain > 0 ? "All checked!" : ""}
            </span>
          )}

          <button
            type="button"
            onClick={handleCopyPrompt}
            className="inline-flex items-center gap-1.5 text-xs font-mono px-2.5 py-1.5 rounded-full bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 transition font-semibold shrink-0"
          >
            {copiedPrompt ? <Check size={12} /> : <Sparkles size={12} />}
            {copiedPrompt ? "Copied!" : "AI Fix Prompt"}
          </button>
        </div>
      </div>
    </section>
  );
}
