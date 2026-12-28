// Pure logic for checks that run after a Vercel production deployment. Network and storage live in
// lib/vercel.ts and the cron route. Keep this file free of I/O so it can be tested directly.

export interface VercelDeploymentSummary {
  uid: string;
  /** Hostnames the deployment is served on. The production alias comes first when Vercel reports it. */
  hosts: string[];
}

/** A check runs only when the newest ready production deployment differs from the last one checked. */
export function shouldCheckDeployment(lastCheckedUid: string | null | undefined, latestUid: string | null | undefined): boolean {
  if (!latestUid) return false;
  return latestUid !== (lastCheckedUid || "");
}

/**
 * The host to audit: the first public hostname on the deployment. Hostnames are validated, so a
 * malformed or internal value can't become an audit target.
 */
export function deploymentHost(deployment: VercelDeploymentSummary): string | null {
  for (const raw of deployment.hosts) {
    const host = String(raw || "").trim().toLowerCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) continue;
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) continue;
    // IP addresses are never audit targets. Hostnames only.
    if (/^\d+(\.\d+){3}$/.test(host)) continue;
    return host;
  }
  return null;
}

export function deploymentAuditUrl(host: string): string {
  return `https://${host}/`;
}
