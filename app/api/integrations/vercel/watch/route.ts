import { NextRequest, NextResponse } from "next/server";
import { requireAuth, AuthError } from "@/lib/auth-server";
import { isTrustedOrigin } from "@/lib/security";
import { isSafeVercelId, listVercelProjects, vercelAccessToken } from "@/lib/integrations/vercel";
import { getVercelConnection, setVercelWatch } from "@/lib/integrations/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Turns checks on or off for one project. The project must exist in the user's own Vercel account. */
export async function POST(req: NextRequest) {
  if (!isTrustedOrigin(req)) return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403 });
  try {
    const identity = await requireAuth(req, { requireEmailVerified: true });
    const body = (await req.json().catch(() => null)) as { projectId?: unknown; watch?: unknown } | null;
    const projectId = typeof body?.projectId === "string" ? body.projectId : "";
    if (!isSafeVercelId(projectId) || projectId.includes(".")) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    if (typeof body?.watch !== "boolean") return NextResponse.json({ error: "Set watch to true or false." }, { status: 400 });

    const conn = await getVercelConnection(identity.uid);
    if (!conn) return NextResponse.json({ error: "Connect Vercel first." }, { status: 409 });
    const live = await listVercelProjects(await vercelAccessToken(conn.installationId), conn.teamId);
    const project = live.find((p) => p.id === projectId);
    if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });

    await setVercelWatch(identity.uid, project.id, project.name, body.watch);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't update that project." }, { status: 500 });
  }
}
