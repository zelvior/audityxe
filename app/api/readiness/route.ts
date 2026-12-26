import { NextRequest, NextResponse } from "next/server";
import { clientIp, ipSubject } from "@/lib/abuse/core";
import { consumeWindows } from "@/lib/rate-windows";
import { READINESS_LIMITS } from "@/lib/auto-pr-policy";
import { normalizeAuditUrl } from "@/lib/analyze";
import { fetchSafe } from "@/lib/url-safety";
import { AgentSignals, scoreAgentReadiness } from "@/lib/agent-readiness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NO_STORE = { "cache-control": "no-store" };
const MAX_BODY_CHARS = 512_000;
const PROBE_TIMEOUT_MS = 6_000;

async function probeText(url: string): Promise<{ status: number; body: string } | null> {
  try {
    const res = await fetchSafe(url, { timeoutMs: PROBE_TIMEOUT_MS, maxRedirects: 3, headers: { accept: "text/plain,text/html,*/*" } });
    const body = res.status === 200 ? (await res.text()).slice(0, MAX_BODY_CHARS) : "";
    return { status: res.status, body };
  } catch {
    return null;
  }
}

/**
 * GET /api/readiness?url=... Gathers the public signals agents and AI crawlers look for
 * (robots.txt, llms.txt, sitemap, JSON-LD, OpenAPI, MCP discovery, text alternatives)
 * and scores them with lib/agent-readiness.ts. Every probe goes through fetchSafe (SSRF
 * checks, timeouts). The route is rate limited per IP.
 */
export async function GET(req: NextRequest) {
  const limit = await consumeWindows("readiness-ip", ipSubject(clientIp(req)), READINESS_LIMITS.ip).catch(() => null);
  if (!limit) return NextResponse.json({ error: "Readiness check is temporarily unavailable." }, { status: 503, headers: NO_STORE });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many readiness checks. Try again later.", code: "RATE_LIMITED" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSec) } }
    );
  }

  let target: URL;
  try {
    target = new URL(normalizeAuditUrl(req.nextUrl.searchParams.get("url") ?? ""));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid URL." }, { status: 400, headers: NO_STORE });
  }
  const origin = target.origin;
  const at = (path: string) => `${origin}${path}`;

  const [home, robots, llms, llmsFull, sitemap, openapiJson, openapiYaml, mcp] = await Promise.all([
    probeText(origin + "/"),
    probeText(at("/robots.txt")),
    probeText(at("/llms.txt")),
    probeText(at("/llms-full.txt")),
    probeText(at("/sitemap.xml")),
    probeText(at("/openapi.json")),
    probeText(at("/openapi.yaml")),
    probeText(at("/.well-known/mcp.json")),
  ]);

  const robotsTxt = robots && robots.status === 200 ? robots.body : null;
  const jsonLdBlocks = home ? (home.body.match(/<script[^>]+type=["']application\/ld\+json["']/gi) || []).length : 0;

  const signals: AgentSignals = {
    robotsTxt,
    llmsTxt: !!llms && llms.status === 200,
    sitemap: (!!sitemap && sitemap.status === 200) || /^\s*sitemap:/im.test(robotsTxt ?? ""),
    jsonLdBlocks,
    openApiSpec: (!!openapiJson && openapiJson.status === 200) || (!!openapiYaml && openapiYaml.status === 200),
    mcpEndpoint: !!mcp && mcp.status === 200,
    textAlternative: (!!llmsFull && llmsFull.status === 200) || (!!llms && llms.status === 200),
  };

  return NextResponse.json({ url: origin, signals, readiness: scoreAgentReadiness(signals) }, { status: 200, headers: NO_STORE });
}
