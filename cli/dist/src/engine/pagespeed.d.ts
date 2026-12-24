import { PageSpeedSummary } from "./types";
export declare const EMPTY_PAGESPEED_SUMMARY: PageSpeedSummary;
type LoadingExperienceObj = {
    metrics?: Record<string, {
        percentile?: number;
        category?: string;
    }>;
    overall_category?: string;
};
export declare function extractFieldData(data: {
    loadingExperience?: LoadingExperienceObj;
    originLoadingExperience?: LoadingExperienceObj;
}): PageSpeedSummary["fieldData"];
export declare function extractLighthouseTopIssues(audits: Record<string, {
    score?: number | null;
    scoreDisplayMode?: string;
    title?: string;
    description?: string;
}>): {
    id: string;
    title: string;
    description: string;
}[];
export declare function fetchPageSpeedInsights(targetUrl: string, byokApiKey?: string | null): Promise<PageSpeedSummary>;
export {};
