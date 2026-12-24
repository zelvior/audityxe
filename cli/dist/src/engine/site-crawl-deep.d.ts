export interface DeepCrawledPage {
    url: string;
    statusCode: number | null;
    finalUrl: string | null;
    title: string | null;
    metaDescription: string | null;
    h1Count: number;
    wordCount: number;
    isThinContent: boolean;
    isJsRenderedShell: boolean;
    isNoindex: boolean;
    canonicalUrl: string | null;
    internalLinks: string[];
    brokenLinks: {
        url: string;
        statusCode: number;
        label: string;
    }[];
    missingAltCount: number;
    loadTimeMs: number;
    error: string | null;
    discoveredVia?: "seed" | "link" | "sitemap";
}
export interface DeepSiteCrawlResult {
    crawledCount: number;
    discoveredCount: number;
    pageLimitReached: boolean;
    robotsTxtFetched: boolean;
    robotsDisallowRules: string[];
    sitemapUrlsFound: number;
    sitemapSeedsCrawled: number;
    pages: DeepCrawledPage[];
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
    slowPages: {
        url: string;
        loadTimeMs: number;
    }[];
}
export declare function crawlSiteDeep(startUrl: string, options?: {
    pageLimit?: number;
    timeoutMs?: number;
    concurrency?: number;
    checkLinks?: boolean;
    allowLocal?: boolean;
}): Promise<DeepSiteCrawlResult>;
