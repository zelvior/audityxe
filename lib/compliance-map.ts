// Maps audit findings to control references (WCAG 2.2, OWASP ASVS 4.0, GDPR/ePrivacy).
// This is an indicator, not a certification: a passing row means the automated check found no
// problem for that control, not that the site complies. The control IDs and the keyword matching
// are heuristics and need review by a qualified person before any compliance claim is made.

export interface ComplianceControl {
  framework: string;
  control: string;
  title: string;
  match: RegExp;
}

export const COMPLIANCE_CONTROLS: ComplianceControl[] = [
  { framework: "WCAG 2.2", control: "1.1.1", title: "Non-text content has a text alternative", match: /alt text|alt attribute|\balt\b/i },
  { framework: "WCAG 2.2", control: "2.4.2", title: "Pages have descriptive titles", match: /page title|<title>|title tag/i },
  { framework: "WCAG 2.2", control: "3.1.1", title: "Language of the page is set", match: /lang attribute|html lang|page language/i },
  { framework: "WCAG 2.2", control: "1.4.3", title: "Minimum text contrast", match: /contrast/i },
  { framework: "OWASP ASVS 4.0", control: "9.1.1", title: "TLS for all client connections", match: /\bhttps\b|\btls\b|ssl certificate/i },
  { framework: "OWASP ASVS 4.0", control: "14.4.5", title: "Strict-Transport-Security header", match: /strict-transport|\bhsts\b/i },
  { framework: "OWASP ASVS 4.0", control: "14.4.3", title: "Content-Security-Policy header", match: /content-security-policy|\bcsp\b/i },
  { framework: "GDPR", control: "Art. 13", title: "Privacy information is provided", match: /privacy policy/i },
  { framework: "ePrivacy / GDPR", control: "Art. 7", title: "Cookie consent", match: /cookie/i },
];

export interface FindingInput {
  label: string;
  status: "pass" | "warn" | "warning" | "fail";
}

export type ControlStatus = "pass" | "fail" | "not-assessed";

export interface ControlResult extends ComplianceControl {
  status: ControlStatus;
  matchedFindings: string[];
}

export function mapFindingsToCompliance(findings: FindingInput[], controls: ComplianceControl[] = COMPLIANCE_CONTROLS): ControlResult[] {
  return controls.map((c) => {
    const matched = findings.filter((f) => c.match.test(f.label));
    if (matched.length === 0) return { ...c, status: "not-assessed" as const, matchedFindings: [] };
    const problem = matched.some((f) => f.status === "fail" || f.status === "warn" || f.status === "warning");
    return { ...c, status: problem ? ("fail" as const) : ("pass" as const), matchedFindings: matched.map((f) => f.label) };
  });
}
