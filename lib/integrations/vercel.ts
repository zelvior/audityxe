// Vercel connection. Audityxe is installed as a Vercel integration. The install redirects back with
// a code, which is exchanged for an access token scoped to the installing account or team.
// The token is stored encrypted and is used only to read projects and deployments.
// Docs: https://examples.vercel.com/docs/integrations/create-integration/vercel-api-integrations

const API = "https://api.vercel.com";

export function isSafeVercelId(value: string): boolean {
  return /^[A-Za-z0-9_.-]{1,100}$/.test(value);
}

export function buildVercelInstallUrl(slug: string, state: string): string {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new Error("VERCEL_INTEGRATION_SLUG is not valid.");
  const params = new URLSearchParams({ state });
  return `https://vercel.com/integrations/${slug}/new?${params.toString()}`;
}

export function buildTokenBody(input: { clientId: string; clientSecret: string; code: string; redirectUri: string }): URLSearchParams {
  return new URLSearchParams({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    code: input.code,
    redirect_uri: input.redirectUri,
  });
}

export interface VercelToken {
  accessToken: string;
  teamId: string | null;
}

export async function exchangeVercelCode(code: string, redirectUri: string): Promise<VercelToken> {
  const clientId = process.env.VERCEL_CLIENT_ID || "";
  const clientSecret = process.env.VERCEL_CLIENT_SECRET || "";
  if (!clientId || !clientSecret) throw new Error("Vercel integration is not configured.");
  const res = await fetch(`${API}/v2/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: buildTokenBody({ clientId, clientSecret, code, redirectUri }),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!res.ok) throw new Error(`Vercel rejected the installation (${res.status}).`);
  const data = (await res.json().catch(() => null)) as { access_token?: unknown; team_id?: unknown } | null;
  if (!data || typeof data.access_token !== "string") throw new Error("Vercel returned no token.");
  const teamId = typeof data.team_id === "string" && isSafeVercelId(data.team_id) ? data.team_id : null;
  return { accessToken: data.access_token, teamId };
}

function scoped(path: string, teamId: string | null, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams(extra);
  if (teamId) params.set("teamId", teamId);
  const qs = params.toString();
  return `${API}${path}${qs ? `?${qs}` : ""}`;
}

async function vercelGet<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (res.status === 401 || res.status === 403) throw new Error("VERCEL_AUTH");
  if (!res.ok) throw new Error(`Vercel API error (${res.status}).`);
  return (await res.json()) as T;
}

export interface VercelProjectSummary {
  id: string;
  name: string;
}

export async function listVercelProjects(token: string, teamId: string | null): Promise<VercelProjectSummary[]> {
  const data = await vercelGet<{ projects?: Array<{ id?: unknown; name?: unknown }> }>(
    scoped("/v9/projects", teamId, { limit: "100" }),
    token
  );
  return (data.projects || [])
    .filter((p) => typeof p.id === "string" && isSafeVercelId(p.id as string) && typeof p.name === "string")
    .map((p) => ({ id: p.id as string, name: (p.name as string).slice(0, 100) }));
}

export interface LatestProductionDeployment {
  uid: string;
  hosts: string[];
}

/** The newest ready production deployment of a project, or null when there is none. */
export async function latestProductionDeployment(token: string, teamId: string | null, projectId: string): Promise<LatestProductionDeployment | null> {
  const data = await vercelGet<{ deployments?: Array<{ uid?: unknown; url?: unknown; alias?: unknown }> }>(
    scoped("/v6/deployments", teamId, { projectId, target: "production", state: "READY", limit: "1" }),
    token
  );
  const d = data.deployments?.[0];
  if (!d || typeof d.uid !== "string" || !isSafeVercelId(d.uid)) return null;
  const aliases = Array.isArray(d.alias) ? d.alias.filter((a): a is string => typeof a === "string") : [];
  const url = typeof d.url === "string" ? d.url : "";
  return { uid: d.uid, hosts: [...aliases, url] };
}
