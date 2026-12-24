"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildSarifReport = buildSarifReport;
function slugify(text) {
    return (text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64) || "finding");
}
function sarifLevel(status, severity) {
    if (status === "fail")
        return "error";
    if (status === "warn" || status === "warning") {
        return severity === "critical" || severity === "high" ? "error" : "warning";
    }
    return "note";
}
function securitySeverityScore(severity) {
    switch (severity) {
        case "critical":
            return "9.0";
        case "high":
            return "7.5";
        case "medium":
            return "5.0";
        case "low":
            return "3.0";
        default:
            return "5.0";
    }
}
/**
 * Converts an Audityxe AuditResult into a valid SARIF 2.1.0 document suitable
 * for GitHub Code Scanning (`github/codeql-action/upload-sarif`) and IDE SARIF viewers.
 */
function buildSarifReport(result, toolVersion = "1.1.0") {
    const rulesMap = new Map();
    const sarifResults = [];
    const targetUri = /^https?:\/\//i.test(result.url) ? result.url : `https://${result.url}`;
    for (const mod of result.modules || []) {
        for (const f of mod.findings || []) {
            if (f.unverifiable)
                continue;
            const normStatus = f.status === "warning" ? "warn" : f.status;
            if (normStatus !== "fail" && normStatus !== "warn")
                continue;
            const severity = f.severity ?? (normStatus === "fail" ? "high" : "medium");
            const ruleId = `audityxe/${slugify(mod.id)}/${slugify(f.label)}`;
            if (!rulesMap.has(ruleId)) {
                rulesMap.set(ruleId, {
                    id: ruleId,
                    name: f.label.slice(0, 100),
                    shortDescription: { text: f.label },
                    fullDescription: { text: f.detail },
                    helpUri: "https://audityxe.com",
                    properties: {
                        category: mod.label,
                        tags: ["audityxe", slugify(mod.id), "security", "quality"],
                        "security-severity": securitySeverityScore(severity),
                    },
                });
            }
            const msg = f.evidence ? `${f.label}: ${f.detail} (Evidence: ${f.evidence})` : `${f.label}: ${f.detail}`;
            sarifResults.push({
                ruleId,
                level: sarifLevel(normStatus, severity),
                message: { text: msg },
                locations: [
                    {
                        physicalLocation: {
                            artifactLocation: { uri: targetUri },
                        },
                    },
                ],
                properties: {
                    evidence: f.evidence ?? null,
                    severity,
                    module: mod.label,
                },
            });
        }
    }
    return {
        $schema: "https://json.schemastore.org/sarif-2.1.0.json",
        version: "2.1.0",
        runs: [
            {
                tool: {
                    driver: {
                        name: "Audityxe",
                        version: toolVersion,
                        informationUri: "https://audityxe.com",
                        rules: Array.from(rulesMap.values()),
                    },
                },
                results: sarifResults,
                properties: {
                    auditedUrl: result.url,
                    overallScore: result.overall,
                    securityGrade: result.securityGrade ?? null,
                },
            },
        ],
    };
}
