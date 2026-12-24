export interface MaxCrawledPage {
    url: string;
    statusCode: number | null;
    title: string | null;
    metaDescription: string | null;
    h1Count: number;
    wordCount: number;
    isThinContent: boolean;
    isJsRenderedShell: boolean;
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
    loadTimeMs: number;
    error: string | null;
}
export interface MaxSiteCrawlResult {
    crawledCount: number;
    discoveredCount: number;
    pageLimitReached: boolean;
    robotsTxtFetched: boolean;
    robotsDisallowRules: string[];
    sitemapUrlsFound: number;
    sitemapSeedsCrawled: number;
    pages: MaxCrawledPage[];
    brokenLinksTotal: number;
    orphanUrls: string[];
    duplicateTitles: {
        title: string;
        urls: string[];
    }[];
    duplicateDescriptions: {
        description: string;
        urls: string[];
    }[];
    thinPages: string[];
    noindexPages: string[];
    missingTitleCount: number;
    missingMetaDescriptionCount: number;
    missingH1Count: number;
    multipleH1Count: number;
}
export declare function crawlSiteMax(startUrl: string, options?: {
    mode?: "max" | "ultra";
    pageLimit?: number;
    budget?: number;
    maxDepth?: number;
    timeoutMs?: number;
    concurrency?: number;
    retries?: number;
    allowLocal?: boolean;
}): Promise<MaxSiteCrawlResult>;
