import type { AuditResult } from "./engine/types";
import { AuditDiffResult } from "./engine/audit-diff";
export interface ParsedArgs {
    url?: string;
    deep: boolean;
    max: boolean;
    ultra: boolean;
    compareUrl?: string;
    psiKey?: string;
    minScore?: number;
    baselineFile?: string;
    failOnRegression?: number;
    diffFiles?: [string, string];
    sarifPath?: string;
    fixPrompt: boolean;
    exportPath?: string;
    track: boolean;
    json: boolean;
    color: boolean;
    help: boolean;
    version: boolean;
}
export declare function parseArgs(argv: string[]): ParsedArgs;
export declare function formatReportLines(result: AuditResult, useColor: boolean): string[];
export declare function formatDiffLines(diff: AuditDiffResult, useColor: boolean): string[];
export declare function main(argv: string[]): Promise<void>;
