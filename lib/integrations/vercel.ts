// Vercel connection. Audityxe is installed as a Vercel integration. The install redirects back with
// a code. Exchanging it returns an installation_id and a short-lived token (about one hour). Vercel
// no longer issues long-lived tokens or refresh tokens, so we store only the installation_id and
// request a fresh token with the client_credentials grant whenever we need one.
// Docs: https://vercel.com/docs/integrations/create-integration/short-lived-access-tokens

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

export interface VercelInstallation {
  installationId: string;
  teamId: string | null;
}

function clientCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.VERCEL_CLIENT_ID || "";
  const clientSecret = process.env.VERCEL_CLIENT_SECRET || "";
  if (!clientId || !clientSecret) throw new Error("Vercel integration is not configured.");
  return { clientId, clientSecret };
}

/** Exchanges the install code. Returns the installation id, which is what we keep. */
export async function exchangeVercelCode(code: string, redirectUri: string): Promise<VercelInstallation> {
  const { clientId, clientSecret } = clientCredentials();
  const res = await fetch(`${API}/v2/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: buildTokenBody({ clientId, clientSecret, code, redirectUri }),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!res.ok) throw new Error(`Vercel rejected the installation (${res.status}).`);
  const data = (await res.json().catch(() => null)) as { installation_id?: unknown; team_id?: unknown } | null;
  if (!data || typeof data.installation_id !== "string" || !isSafeVercelId(data.installation_id)) {
    throw new Error("Vercel returned no installation.");
  }
  const teamId = typeof data.team_id === "string" && isSafeVercelId(data.team_id) ? data.team_id : null;
  return { installationId: data.installation_id, teamId };
}

export function buildClientCredentialsBody(installationId: string): URLSearchParams {
  return new URLSearchParams({ grant_type: "client_credentials", installation_id: installationId });
}

interface CachedToken {
  token: string;
  expiresAt: number;
}
const tokenCache = new Map<string, CachedToken>();
const REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * A short-lived token for one installation, requested with client_credentials and cached until
 * shortly before it expires. Throws VERCEL_AUTH when Vercel refuses it, which happens after the
 * integration is uninstalled.
 */
export async function vercelAccessToken(installationId: string): Promise<string> {
  if (!isSafeVercelId(installationId)) throw new Error("VERCEL_AUTH");
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAt - REFRESH_MARGIN_MS > Date.now()) return cached.token;

  const { clientId, clientSecret } = clientCredentials();
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(`${API}/v2/oauth/access_token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body: buildClientCredentialsBody(installationId),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    tokenCache.delete(installationId);
    throw new Error("VERCEL_AUTH");
  }
  if (!res.ok) throw new Error(`Vercel token request failed (${res.status}).`);
  const data = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
  if (!data || typeof data.access_token !== "string") throw new Error("Vercel returned no token.");
  const ttlMs = (typeof data.expires_in === "number" ? data.expires_in : 3600) * 1000;
  tokenCache.set(installationId, { token: data.access_token, expiresAt: Date.now() + ttlMs });
  return data.access_token;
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
