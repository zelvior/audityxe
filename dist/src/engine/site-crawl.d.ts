export interface CrawledPageSummary {
    url: string;
    statusCode: number | null;
    error: string | null;
    title: string | null;
    metaDescription: string | null;
    h1Count: number;
    h1Text: string | null;
    wordCount: number;
    isThinContent: boolean;
    isJsRenderedShell: boolean;
    hasDoctype: boolean;
    isNoindex: boolean;
    canonicalUrl: string | null;
    internalLinkCount: number;
    brokenInternalLinks: {
        url: string;
        statusCode: number;
        label: string;
    }[];
    missingAltCount: number;
    discoveredVia: "seed" | "link" | "sitemap";
}
export interface SiteCrawlResult {
    crawledCount: number;
    discoveredCount: number;
    pageLimitReached: boolean;
    robotsTxtFetched: boolean;
    robotsDisallowRules: string[];
    sitemapUrlsFound: number;
    pages: CrawledPageSummary[];
    brokenInternalLinksTotal: number;
    orphanSitemapUrls: string[];
    duplicateTitles: {
        title: string;
        urls: string[];
    }[];
    duplicateMetaDescriptions: {
        description: string;
        urls: string[];
    }[];
    missingTitleCount: number;
    missingMetaDescriptionCount: number;
    missingH1Count: number;
    multipleH1Count: number;
    thinContentCount: number;
    noindexCount: number;
    httpErrorPagesCount: number;
}
export declare function isJsRenderedShellHtml(html: string, wordCount: number): boolean;
export declare function isGenuineThinContent(html: string, wordCount: number): boolean;
export declare function crawlSite(startUrl: string, options?: {
    pageLimit?: number;
    timeoutMs?: number;
    concurrency?: number;
    allowLocal?: boolean;
}): Promise<SiteCrawlResult>;
export declare function crawlSiteMax(startUrl: string, options?: {
    pageLimit?: number;
    timeoutMs?: number;
    budget?: number;
    concurrency?: number;
}): Promise<SiteCrawlResult & {
    sitemapSeedsEnqueued: number;
}>;
