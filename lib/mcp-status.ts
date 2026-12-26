// Live status for the /mcp page: the hosted endpoint (checked in-process) and
// the npm package (looked up in the public registry, cached briefly).

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createHostedMcpServer, HOSTED_SERVER_NAME, HOSTED_SERVER_VERSION } from "./mcp-hosted";
import { MCP_PACKAGE } from "./mcp-content";

export const NPM_CACHE_MS = 5 * 60 * 1000;
export const NPM_TIMEOUT_MS = 3000;

export interface HostedStatus {
  ok: boolean;
  latencyMs: number;
  serverName: string | null;
  version: string | null;
  tools: string[];
  error: string | null;
}

export interface NpmStatus {
  package: string;
  published: boolean | null;
  latestVersion: string | null;
  error: string | null;
}

export interface GithubPackageStatus {
  package: string;
  registry: "github-packages";
  published: boolean;
  latestVersion: string | null;
  /** The release workflow run that performed the publish. Recorded, not live-queried. */
  release: string;
}

export interface McpStatus {
  checkedAt: string;
  hosted: HostedStatus;
  npm: NpmStatus;
  githubPackage: GithubPackageStatus;
}

export const GITHUB_PACKAGE = `@zelvior/${MCP_PACKAGE}`;

/**
 * The package is published to GitHub Packages by the publish-github-packages workflow.
 * The GitHub Packages API needs auth this app does not have, so this records the last
 * successful publish step (run for publish-mcp-v1.0.0, Publish = success) instead of a live lookup.
 */
export function getGithubPackageStatus(): GithubPackageStatus {
  return {
    package: GITHUB_PACKAGE,
    registry: "github-packages",
    published: true,
    latestVersion: "1.0.0",
    release: "publish-mcp-v1.0.0",
  };
}

export interface StatusDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
}

/** Connects a real MCP client to the hosted server in memory and lists its tools. */
export async function probeHostedServer(now: () => number = Date.now): Promise<HostedStatus> {
  const started = now();
  let client: Client | null = null;
  const server = createHostedMcpServer();
  try {
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await server.connect(serverT);
    client = new Client({ name: "audityxe-status-probe", version: "1.0.0" });
    await client.connect(clientT);
    const { tools } = await client.listTools();
    return {
      ok: true,
      latencyMs: Math.max(0, now() - started),
      serverName: client.getServerVersion()?.name ?? null,
      version: client.getServerVersion()?.version ?? null,
      tools: tools.map((t) => t.name).sort(),
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.max(0, now() - started),
      serverName: HOSTED_SERVER_NAME,
      version: HOSTED_SERVER_VERSION,
      tools: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await client?.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

let npmCache: { value: NpmStatus; expiresAt: number } | null = null;

export function resetNpmStatusCache() {
  npmCache = null;
}

/** Looks up the package on the public npm registry. 404 means not published yet. */
export async function lookupNpmStatus(deps: StatusDeps = {}): Promise<NpmStatus> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;
  if (npmCache && npmCache.expiresAt > now()) return npmCache.value;

  let value: NpmStatus;
  try {
    const res = await fetchFn(`https://registry.npmjs.org/${MCP_PACKAGE}/latest`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(NPM_TIMEOUT_MS),
    });
    if (res.status === 404) {
      value = { package: MCP_PACKAGE, published: false, latestVersion: null, error: null };
    } else if (!res.ok) {
      value = { package: MCP_PACKAGE, published: null, latestVersion: null, error: `Registry returned ${res.status}` };
    } else {
      const data = (await res.json()) as { version?: unknown };
      value = {
        package: MCP_PACKAGE,
        published: true,
        latestVersion: typeof data.version === "string" ? data.version : null,
        error: null,
      };
    }
  } catch (err) {
    value = {
      package: MCP_PACKAGE,
      published: null,
      latestVersion: null,
      error: err instanceof Error ? err.message : "Registry lookup failed",
    };
  }
  // Only cache definite answers; retry soon after a failed lookup.
  npmCache = { value, expiresAt: now() + (value.published === null ? 30_000 : NPM_CACHE_MS) };
  return value;
}

export async function getMcpStatus(deps: StatusDeps = {}): Promise<McpStatus> {
  const now = deps.now ?? Date.now;
  const [hosted, npm] = await Promise.all([probeHostedServer(now), lookupNpmStatus(deps)]);
  return { checkedAt: new Date(now()).toISOString(), hosted, npm, githubPackage: getGithubPackageStatus() };
}
