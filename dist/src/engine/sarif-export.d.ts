import { AuditResult } from "./types";
export interface SarifLog {
    $schema: string;
    version: "2.1.0";
    runs: {
        tool: {
            driver: {
                name: "Audityxe";
                version: string;
                informationUri: string;
                rules: {
                    id: string;
                    name: string;
                    shortDescription: {
                        text: string;
                    };
                    fullDescription: {
                        text: string;
                    };
                    helpUri: string;
                    properties: {
                        category: string;
                        tags: string[];
                        "security-severity"?: string;
                    };
                }[];
            };
        };
        results: {
            ruleId: string;
            level: "error" | "warning" | "note";
            message: {
                text: string;
            };
            locations: {
                physicalLocation: {
                    artifactLocation: {
                        uri: string;
                    };
                };
            }[];
            properties?: {
                evidence?: string | null;
                severity?: string | null;
                module?: string;
            };
        }[];
        properties: {
            auditedUrl: string;
            overallScore: number;
            securityGrade?: string | null;
        };
    }[];
}
/**
 * Converts an Audityxe AuditResult into a valid SARIF 2.1.0 document suitable
 * for GitHub Code Scanning (`github/codeql-action/upload-sarif`) and IDE SARIF viewers.
 */
export declare function buildSarifReport(result: AuditResult, toolVersion?: string): SarifLog;
