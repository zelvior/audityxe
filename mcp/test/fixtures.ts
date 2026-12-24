import type { AuditResult, FixItem } from "audityxe-cli/dist/src/engine/types";

export function makeFix(i: number): FixItem {
  return {
    id: `fix-${i}`,
    category: "seo",
    target: `<head> item ${i}`,
    problem: `Problem ${i}`,
    evidence: `Evidence ${i}`,
    fix: `Fix ${i}`,
    snippet: `<meta name="x${i}" />`,
    language: "html",
  };
}

export function makeResult(url = "https://example.com/", fixCount = 3): AuditResult {
  return {
    url,
    overall: 6.4,
    verdict: "example.com has a solid foundation (6.4/10).",
    crawlMode: "fast",
    securityGrade: "B",
    categories: [
      { key: "seo", label: "SEO", score: 7.1 },
      { key: "security", label: "Security", score: 5.2 },
    ],
    modules: [],
    fixes: Array.from({ length: fixCount }, (_, i) => makeFix(i + 1)),
    xPost: "",
    linkedinPost: "",
  } as unknown as AuditResult;
}
