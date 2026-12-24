import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  AuditService,
  asTextResult,
  errorMessage,
  summarizeAudit,
} from "./core";

export const SERVER_NAME = "audityxe";
export const SERVER_VERSION = "1.0.0";

const crawlModeSchema = z
  .enum(["fast", "deep", "max", "ultra"])
  .optional()
  .describe("fast (homepage sample, default), deep (up to 25 pages), max (up to 50), ultra (up to 100).");

export function createMcpServer(service: AuditService): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    "audit_website",
    {
      title: "Audit a website",
      description:
        "Run a deterministic, evidence-based audit of a live website (SEO, AI search readiness, conversion, UI/UX, messaging, brand, security headers, TLS, DNS email auth, legal pages). Returns a 0-10 score per category, a security grade, and the top findings with exact evidence. Optionally compares against a competitor URL.",
      inputSchema: {
        url: z.string().min(1).describe("The website URL to audit, e.g. https://example.com"),
        competitor_url: z.string().optional().describe("Optional second URL for a head-to-head comparison."),
        crawl_mode: crawlModeSchema,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url, competitor_url, crawl_mode }) => {
      try {
        const result = await service.audit(url, { competitorUrl: competitor_url, crawlMode: crawl_mode });
        return asTextResult(JSON.stringify(summarizeAudit(result), null, 2));
      } catch (err) {
        return asTextResult(`Audit failed: ${errorMessage(err)}`, true);
      }
    }
  );

  server.registerTool(
    "get_fix_prompt",
    {
      title: "Get an AI fix prompt",
      description:
        "Returns a ready-to-paste remediation prompt for AI coding assistants (Cursor, Claude Code, Copilot, Windsurf) listing every confirmed finding with its evidence and code snippet. Reuses the audit from audit_website if it ran recently.",
      inputSchema: {
        url: z.string().min(1).describe("The website URL to build the fix prompt for."),
        crawl_mode: crawlModeSchema,
        max_issues: z.number().int().min(1).max(100).optional().describe("Maximum number of issues to include (default 25)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url, crawl_mode, max_issues }) => {
      try {
        const prompt = await service.fixPrompt(url, { crawlMode: crawl_mode, maxIssues: max_issues });
        return asTextResult(prompt);
      } catch (err) {
        return asTextResult(`Could not build fix prompt: ${errorMessage(err)}`, true);
      }
    }
  );

  return server;
}
