import { AuditResult } from "./types";
export interface AiFixPromptOptions {
    /** Optional set of fix IDs the user checked off as already done (so the prompt focuses on remaining items). */
    completedFixIds?: string[];
    /** Optional maximum number of items to include (default 25). */
    maxIssues?: number;
}
/**
 * Formats an Audityxe AuditResult into a crisp, copy-paste-ready remediation
 * prompt for AI coding assistants (Cursor, Claude Code, GitHub Copilot, Windsurf).
 * Deterministic — uses only verified findings, evidence, and snippets from the audit.
 */
export declare function buildAiFixPrompt(result: AuditResult, options?: AiFixPromptOptions): string;
/**
 * Estimates the potential score gain (0.1 to 2.5 points on the 0–10 overall scale)
 * if a specific fix item is resolved, based on its category weight and severity.
 */
export declare function estimateFixScoreGain(fix: {
    category: string;
    problem: string;
    id?: string;
}, result: AuditResult): number;
