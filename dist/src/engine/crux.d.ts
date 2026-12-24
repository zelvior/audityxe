import { CruxSummary } from "./types";
export declare const EMPTY_CRUX_SUMMARY: CruxSummary;
export declare function fetchCruxSummary(targetUrl: string, byokApiKey?: string | null): Promise<CruxSummary>;
