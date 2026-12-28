import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { listVercelProjects, vercelAccessToken } from "@/lib/integrations/vercel";
import { getVercelConnection, deleteVercelConnection } from "@/lib/integrations/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Connection status and the account's projects, read live from Vercel. Each project shows whether
 * it's watched and its last check (score, URL and time only).
 */
export async function GET(req: NextRequest) {
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const conn = await getVercelConnection(identity.uid);
    if (!conn) return NextResponse.json({ connected: false, projects: [] });
    try {
      const live = await listVercelProjects(await vercelAccessToken(conn.installationId), conn.teamId);
      const projects = live.map((p) => {
        const saved = conn.projects[p.id];
        return {
          id: p.id,
          name: p.name,
          watch: saved?.watch ?? false,
          lastScore: saved?.lastScore ?? null,
          lastUrl: saved?.lastUrl ?? null,
          lastCheckedAt: saved?.lastCheckedAt ?? null,
        };
      });
      return NextResponse.json({ connected: true, reauthorize: false, projects });
    } catch (err) {
      // A revoked or expired token: tell the user to reconnect instead of showing an error page.
      if (err instanceof Error && err.message === "VERCEL_AUTH") {
        return NextResponse.json({ connected: true, reauthorize: true, projects: [] });
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't load your Vercel projects." }, { status: 500 });
  }
}

/** Disconnects Vercel and deletes the stored token. Uninstall the integration in Vercel as well. */
export async function DELETE(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    await deleteVercelConnection(identity.uid);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't disconnect." }, { status: 500 });
  }
}
