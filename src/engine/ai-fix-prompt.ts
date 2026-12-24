import { AuditModuleFinding, AuditResult } from "./types";

const SEV_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export interface AiFixPromptOptions {
  /** Optional set of fix IDs the user checked off as already done (so the prompt focuses on remaining items). */
  completedFixIds?: string[];
  /** Optional maximum number of items to include (default 25). */
  maxIssues?: number;
}

function severityRank(sev?: string | null): number {
  return sev ? SEV_RANK[sev] ?? 2 : 2;
}

/**
 * Formats an Audityxe AuditResult into a crisp, copy-paste-ready remediation
 * prompt for AI coding assistants (Cursor, Claude Code, GitHub Copilot, Windsurf).
 * Deterministic — uses only verified findings, evidence, and snippets from the audit.
 */
export function buildAiFixPrompt(result: AuditResult, options: AiFixPromptOptions = {}): string {
  const completedSet = new Set(options.completedFixIds ?? []);
  const maxIssues = options.maxIssues ?? 25;

  const lines: string[] = [];
  lines.push(`# Fix Audityxe Audit Findings for ${result.url}`);
  lines.push("");
  lines.push(
    `Our site scored **${result.overall.toFixed(1)}/10** (${result.verdict}${result.securityGrade ? `, Security Grade: ${result.securityGrade}` : ""}) in an automated live audit. Please inspect our codebase, configuration, headers, and DNS/HTML templates and fix the verified issues below in priority order.`
  );
  lines.push("");

  // Category breakdown
  if (result.categories.length > 0) {
    lines.push("## Current Category Scores");
    for (const cat of result.categories) {
      lines.push(`- **${cat.label}** (\`${cat.key}\`): **${cat.score.toFixed(1)}/10**`);
    }
    lines.push("");
  }

  // Collect confirmed failing & warning findings from modules (skip unverifiable timeouts)
  const confirmedIssues: {
    source: string;
    label: string;
    status: "fail" | "warn";
    severity: "critical" | "high" | "medium" | "low";
    detail: string;
    evidence: string | null;
  }[] = [];

  for (const mod of result.modules) {
    for (const f of mod.findings) {
      if (f.unverifiable) continue;
      const normStatus = f.status === "warning" ? "warn" : f.status;
      if (normStatus !== "fail" && normStatus !== "warn") continue;
      const sev =
        f.severity ??
        (normStatus === "fail" ? "high" : "medium");
      confirmedIssues.push({
        source: mod.label,
        label: f.label,
        status: normStatus,
        severity: sev,
        detail: f.detail,
        evidence: f.evidence ?? null,
      });
    }
  }

  confirmedIssues.sort((a, b) => {
    const failDiff = (b.status === "fail" ? 1 : 0) - (a.status === "fail" ? 1 : 0);
    if (failDiff !== 0) return failDiff;
    return severityRank(b.severity) - severityRank(a.severity);
  });

  // Curated top fixes with ready snippets (excluding user-checked items)
  const activeFixes = result.fixes.filter((fix) => !completedSet.has(fix.id));
  if (activeFixes.length > 0) {
    lines.push("## Priority Fixes with Suggested Snippets");
    lines.push("");
    activeFixes.forEach((fix, idx) => {
      lines.push(`### ${idx + 1}. [${fix.category}] ${fix.target}`);
      lines.push(`- **Problem**: ${fix.problem}`);
      lines.push(`- **Verified Evidence**: \`${fix.evidence}\``);
      lines.push(`- **Recommended Fix**: ${fix.fix}`);
      if (fix.snippet && fix.snippet.trim()) {
        lines.push("");
        lines.push("```" + (fix.language || "txt"));
        lines.push(fix.snippet.trim());
        lines.push("```");
      }
      lines.push("");
    });
  }

  // Confirmed module findings not already verbatim covered above
  const seenProblems = new Set(activeFixes.map((f) => f.problem.toLowerCase().trim()));
  const extraIssues = confirmedIssues
    .filter((i) => !seenProblems.has(i.label.toLowerCase().trim()))
    .slice(0, maxIssues);

  if (extraIssues.length > 0) {
    lines.push("## Additional Confirmed Audit Findings");
    lines.push("");
    for (const issue of extraIssues) {
      const badge = `${issue.status.toUpperCase()} · ${issue.severity.toUpperCase()}`;
      const ev = issue.evidence ? ` (evidence: \`${issue.evidence.replace(/`/g, "'")}\`)` : "";
      lines.push(`- **[${badge}] ${issue.source} — ${issue.label}**${ev}: ${issue.detail}`);
    }
    lines.push("");
  }

  if (activeFixes.length === 0 && extraIssues.length === 0) {
    lines.push("No confirmed failing or warning checks remain in this audit. Maintain current configurations and re-run after major releases.");
    lines.push("");
  } else {
    lines.push("## Instructions");
    lines.push("1. Address every **FAIL** / **CRITICAL** / **HIGH** item first, then **MEDIUM** and **LOW** warnings.");
    lines.push("2. Keep changes minimal, idiomatic to our stack, and strictly compliant with RFC/WCAG/HTML specs.");
    lines.push("3. Do not fabricate placeholder values — adapt domains, paths, and copy to match this repository.");
    lines.push(`4. After applying fixes, re-run an Audityxe audit on \`${result.url}\` to verify score improvement and zero regressions.`);
    lines.push("");
  }

  return lines.join("\n").trim() + "\n";
}

/**
 * Estimates the potential score gain (0.1 to 2.5 points on the 0–10 overall scale)
 * if a specific fix item is resolved, based on its category weight and severity.
 */
export function estimateFixScoreGain(
  fix: { category: string; problem: string; id?: string },
  result: AuditResult
): number {
  const cat = result.categories.find(
    (c) => c.label.toLowerCase() === fix.category.toLowerCase() || c.key.toLowerCase() === fix.category.toLowerCase()
  );
  const catGap = cat ? Math.max(0, 10 - cat.score) : 3.0;
  if (catGap <= 0.05) return 0.1;

  const text = `${fix.problem} ${fix.id || ""}`.toLowerCase();
  const isCritical = /critical|noindex|https|downgrade|self-signed|takeover|\+all|aria-hidden/i.test(text);
  const isHigh = /hsts|dmarc|csp|unlabeled|viewport|mixed content|cookie|expired|spf|hreflang/i.test(text);

  // Calibrated to the 0–10 overall scale: each category carries 1/6 weight,
  // and high/critical fixes typically recover a larger share of a low category score.
  const fraction = isCritical ? 0.55 : isHigh ? 0.42 : 0.28;
  const rawGain = (catGap * fraction) / 4.5;
  const minFloor = catGap >= 1.0 ? (isCritical || isHigh ? 0.2 : 0.1) : 0.1;
  const gain = Math.min(Math.max(0.1, catGap / 4), Math.max(minFloor, Math.round(rawGain * 10) / 10));
  return Math.min(1.8, Math.max(0.1, Math.round(gain * 10) / 10));
}
