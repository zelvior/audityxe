// Agent-readiness score: how easily AI agents and crawlers can find, read, and use a site.
// Pure: the caller gathers the signals (HTTP fetches happen elsewhere). Weights total 100.

export const AI_CRAWLERS = ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot", "Bytespider"] as const;

export interface AgentSignals {
  /** Raw robots.txt body, or null if the file is missing or unreachable. */
  robotsTxt: string | null;
  llmsTxt: boolean;
  sitemap: boolean;
  /** Number of JSON-LD <script> blocks found on the homepage. */
  jsonLdBlocks: number;
  openApiSpec: boolean;
  mcpEndpoint: boolean;
  /** A plain-text or Markdown version of the content is available. */
  textAlternative: boolean;
}

export type CrawlerAccess = "allowed" | "blocked" | "unspecified";

interface RobotsGroup {
  agents: string[];
  disallowAll: boolean;
  allowAll: boolean;
}

function parseRobotsGroups(robotsTxt: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let collectingAgents = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      if (!current || !collectingAgents) {
        current = { agents: [], disallowAll: false, allowAll: false };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      collectingAgents = true;
      continue;
    }
    collectingAgents = false;
    if (!current) continue;
    if (field === "disallow" && value === "/") current.disallowAll = true;
    if (field === "allow" && value === "/") current.allowAll = true;
  }
  return groups;
}

/** Works out whether each known AI crawler is allowed to fetch the site root. */
export function aiCrawlerAccess(robotsTxt: string | null): Record<string, CrawlerAccess> {
  const result: Record<string, CrawlerAccess> = {};
  const groups = robotsTxt ? parseRobotsGroups(robotsTxt) : [];
  for (const bot of AI_CRAWLERS) {
    const name = bot.toLowerCase();
    // A group that names the bot wins over the wildcard group, as in the robots exclusion spec.
    const named = groups.find((g) => g.agents.includes(name));
    const group = named ?? groups.find((g) => g.agents.includes("*"));
    if (!group) {
      result[bot] = "unspecified";
    } else if (group.disallowAll && !group.allowAll) {
      result[bot] = "blocked";
    } else {
      result[bot] = "allowed";
    }
  }
  return result;
}

export interface ReadinessCheck {
  id: string;
  label: string;
  points: number;
  max: number;
  passed: boolean;
  detail: string;
}

export interface ReadinessResult {
  score: number;
  max: 100;
  level: "agent-ready" | "partly-ready" | "not-ready";
  checks: ReadinessCheck[];
  crawlers: Record<string, CrawlerAccess>;
}

export function scoreAgentReadiness(s: AgentSignals): ReadinessResult {
  const crawlers = aiCrawlerAccess(s.robotsTxt);
  const blockedCount = Object.values(crawlers).filter((v) => v === "blocked").length;
  const crawlerShare = (AI_CRAWLERS.length - blockedCount) / AI_CRAWLERS.length;

  const jsonLdPoints = s.jsonLdBlocks >= 3 ? 15 : s.jsonLdBlocks >= 1 ? 8 : 0;
  const checks: ReadinessCheck[] = [
    {
      id: "ai-crawler-access",
      label: "AI crawlers may read the site",
      max: 20,
      points: Math.round(20 * crawlerShare),
      passed: blockedCount === 0,
      detail: blockedCount === 0 ? "No known AI crawler is blocked in robots.txt." : `${blockedCount} AI crawler(s) blocked in robots.txt.`,
    },
    { id: "llms-txt", label: "llms.txt guide present", max: 15, points: s.llmsTxt ? 15 : 0, passed: s.llmsTxt, detail: s.llmsTxt ? "/llms.txt found." : "/llms.txt not found." },
    { id: "sitemap", label: "Sitemap available", max: 10, points: s.sitemap ? 10 : 0, passed: s.sitemap, detail: s.sitemap ? "Sitemap found." : "No sitemap found." },
    {
      id: "structured-data",
      label: "Structured data (JSON-LD)",
      max: 15,
      points: jsonLdPoints,
      passed: s.jsonLdBlocks >= 1,
      detail: `${s.jsonLdBlocks} JSON-LD block(s) on the homepage.`,
    },
    { id: "openapi", label: "OpenAPI spec for the API", max: 15, points: s.openApiSpec ? 15 : 0, passed: s.openApiSpec, detail: s.openApiSpec ? "OpenAPI spec published." : "No OpenAPI spec published." },
    { id: "mcp", label: "MCP endpoint for tools", max: 15, points: s.mcpEndpoint ? 15 : 0, passed: s.mcpEndpoint, detail: s.mcpEndpoint ? "MCP endpoint found." : "No MCP endpoint found." },
    { id: "text-alternative", label: "Plain-text or Markdown version", max: 10, points: s.textAlternative ? 10 : 0, passed: s.textAlternative, detail: s.textAlternative ? "Text alternative available." : "No text alternative found." },
  ];
  const score = checks.reduce((sum, c) => sum + c.points, 0);
  const level = score >= 80 ? "agent-ready" : score >= 50 ? "partly-ready" : "not-ready";
  return { score, max: 100, level, checks, crawlers };
}
