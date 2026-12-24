import type { AuditResult } from "./engine/types";
export interface ParsedArgs {
    url?: string;
    deep: boolean;
    max: boolean;
    ultra: boolean;
    compareUrl?: string;
    psiKey?: string;
    minScore?: number;
    track: boolean;
    json: boolean;
    color: boolean;
    help: boolean;
    version: boolean;
}
export declare function parseArgs(argv: string[]): ParsedArgs;
export declare function formatReportLines(result: AuditResult, useColor: boolean): string[];
export declare function main(argv: string[]): Promise<void>;
