import { AuditResult, SecurityGrade } from "./types";
export interface AuditDiffCategoryDelta {
    key: string;
    label: string;
    before: number;
    after: number;
    delta: number;
}
export interface AuditDiffItem {
    moduleId: string;
    moduleLabel: string;
    label: string;
    beforeStatus: "pass" | "warn" | "fail" | "absent";
    afterStatus: "pass" | "warn" | "fail" | "absent";
    severity: "critical" | "high" | "medium" | "low";
    detail: string;
    evidence: string | null;
}
export interface AuditDiffResult {
    urlBefore: string;
    urlAfter: string;
    overallBefore: number;
    overallAfter: number;
    overallDelta: number;
    securityGradeBefore: SecurityGrade | null;
    securityGradeAfter: SecurityGrade | null;
    categories: AuditDiffCategoryDelta[];
    fixed: AuditDiffItem[];
    regressed: AuditDiffItem[];
    stillFailing: AuditDiffItem[];
    regressionCount: number;
    fixedCount: number;
}
/**
 * Compares two AuditResult runs (`before` vs `after`) and returns exact score deltas,
 * newly fixed checks, newly regressed checks, and unresolved failures.
 * Works for both Web App "Re-audit & Compare vs Previous Run" ("What Changed?")
 * and CLI `--diff <before.json> <after.json>` / `--baseline` regression gating.
 */
export declare function diffAuditResults(before: AuditResult, after: AuditResult): AuditDiffResult;
/**
 * Extracts an AuditResult from either a raw AuditResult JSON, a versioned
 * ExportPayload (`{ schemaVersion, ... }`), or a CLI `--json` output (`{ result: ... }`).
 * Keeps CLI `--baseline` and `--diff` resilient across all export shapes Audityxe produces.
 */
export declare function unwrapAuditResultJson(raw: unknown): AuditResult;
