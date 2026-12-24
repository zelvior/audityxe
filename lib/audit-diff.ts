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

type NormStatus = "pass" | "warn" | "fail";

function normalizeStatus(status: "pass" | "warn" | "warning" | "fail", unverifiable?: boolean): NormStatus {
  if (unverifiable) return "pass";
  if (status === "fail") return "fail";
  if (status === "warn" || status === "warning") return "warn";
  return "pass";
}

function normKey(moduleId: string, label: string): string {
  return `${moduleId.toLowerCase()}::${label.toLowerCase().replace(/\s+/g, " ").trim()}`;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Compares two AuditResult runs (`before` vs `after`) and returns exact score deltas,
 * newly fixed checks, newly regressed checks, and unresolved failures.
 * Works for both Web App "Re-audit & Compare vs Previous Run" ("What Changed?")
 * and CLI `--diff <before.json> <after.json>` / `--baseline` regression gating.
 */
export function diffAuditResults(before: AuditResult, after: AuditResult): AuditDiffResult {
  const beforeMap = new Map<
    string,
    {
      moduleId: string;
      moduleLabel: string;
      label: string;
      status: NormStatus;
      severity: "critical" | "high" | "medium" | "low";
      detail: string;
      evidence: string | null;
    }
  >();

  for (const mod of before.modules || []) {
    for (const f of mod.findings || []) {
      const st = normalizeStatus(f.status, f.unverifiable);
      beforeMap.set(normKey(mod.id, f.label), {
        moduleId: mod.id,
        moduleLabel: mod.label,
        label: f.label,
        status: st,
        severity: f.severity ?? (st === "fail" ? "high" : st === "warn" ? "medium" : "low"),
        detail: f.detail,
        evidence: f.evidence ?? null,
      });
    }
  }

  const afterMap = new Map<
    string,
    {
      moduleId: string;
      moduleLabel: string;
      label: string;
      status: NormStatus;
      severity: "critical" | "high" | "medium" | "low";
      detail: string;
      evidence: string | null;
    }
  >();

  for (const mod of after.modules || []) {
    for (const f of mod.findings || []) {
      const st = normalizeStatus(f.status, f.unverifiable);
      afterMap.set(normKey(mod.id, f.label), {
        moduleId: mod.id,
        moduleLabel: mod.label,
        label: f.label,
        status: st,
        severity: f.severity ?? (st === "fail" ? "high" : st === "warn" ? "medium" : "low"),
        detail: f.detail,
        evidence: f.evidence ?? null,
      });
    }
  }

  const fixed: AuditDiffItem[] = [];
  const regressed: AuditDiffItem[] = [];
  const stillFailing: AuditDiffItem[] = [];

  const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  for (const key of allKeys) {
    const b = beforeMap.get(key);
    const a = afterMap.get(key);
    const bStatus = b ? b.status : "absent";
    const aStatus = a ? a.status : "absent";

    if ((bStatus === "fail" || bStatus === "warn") && (aStatus === "pass" || aStatus === "absent")) {
      fixed.push({
        moduleId: (a || b)!.moduleId,
        moduleLabel: (a || b)!.moduleLabel,
        label: (a || b)!.label,
        beforeStatus: bStatus,
        afterStatus: aStatus,
        severity: b!.severity,
        detail: a?.detail || b!.detail,
        evidence: a?.evidence ?? b?.evidence ?? null,
      });
    } else if ((bStatus === "pass" || bStatus === "absent") && (aStatus === "fail" || aStatus === "warn")) {
      regressed.push({
        moduleId: a!.moduleId,
        moduleLabel: a!.moduleLabel,
        label: a!.label,
        beforeStatus: bStatus,
        afterStatus: aStatus,
        severity: a!.severity,
        detail: a!.detail,
        evidence: a!.evidence,
      });
    } else if (bStatus === "warn" && aStatus === "fail") {
      regressed.push({
        moduleId: a!.moduleId,
        moduleLabel: a!.moduleLabel,
        label: a!.label,
        beforeStatus: bStatus,
        afterStatus: aStatus,
        severity: a!.severity,
        detail: `Escalated from warning to failure: ${a!.detail}`,
        evidence: a!.evidence,
      });
    } else if ((bStatus === "fail" || bStatus === "warn") && (aStatus === "fail" || aStatus === "warn")) {
      stillFailing.push({
        moduleId: a!.moduleId,
        moduleLabel: a!.moduleLabel,
        label: a!.label,
        beforeStatus: bStatus,
        afterStatus: aStatus,
        severity: a!.severity,
        detail: a!.detail,
        evidence: a!.evidence,
      });
    }
  }

  const categories: AuditDiffCategoryDelta[] = (after.categories || []).map((afterCat) => {
    const prev = (before.categories || []).find((c) => c.key === afterCat.key);
    const bVal = prev ? prev.score : afterCat.score;
    return {
      key: afterCat.key,
      label: afterCat.label,
      before: bVal,
      after: afterCat.score,
      delta: round1(afterCat.score - bVal),
    };
  });

  return {
    urlBefore: before.url,
    urlAfter: after.url,
    overallBefore: before.overall,
    overallAfter: after.overall,
    overallDelta: round1(after.overall - before.overall),
    securityGradeBefore: before.securityGrade ?? null,
    securityGradeAfter: after.securityGrade ?? null,
    categories,
    fixed,
    regressed,
    stillFailing,
    regressionCount: regressed.length,
    fixedCount: fixed.length,
  };
}

/**
 * Extracts an AuditResult from either a raw AuditResult JSON, a versioned
 * ExportPayload (`{ schemaVersion, ... }`), or a CLI `--json` output (`{ result: ... }`).
 * Keeps CLI `--baseline` and `--diff` resilient across all export shapes Audityxe produces.
 */
export function unwrapAuditResultJson(raw: unknown): AuditResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Expected an audit result JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  // CLI JSON wrapper `{ ok, result: { url, overall, categories, modules } }`
  if (obj.result && typeof obj.result === "object" && "overall" in (obj.result as Record<string, unknown>)) {
    return obj.result as AuditResult;
  }
  // Direct AuditResult `{ url, overall, categories, modules }`
  if (typeof obj.overall === "number" && Array.isArray(obj.categories)) {
    return obj as unknown as AuditResult;
  }
  throw new Error("JSON file does not look like a valid Audityxe audit result.");
}
