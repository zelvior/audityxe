import { NextRequest, NextResponse } from "next/server";
import { paymentSiteUrl } from "@/lib/payment-site-url";
import { consumeOAuthState } from "@/lib/integrations/oauth-state";
import { exchangeVercelCode } from "@/lib/integrations/vercel";
import { saveVercelConnection } from "@/lib/integrations/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Vercel redirects here after the install. The state is single-use and bound to the user who started. */
export async function GET(req: NextRequest) {
  const site = paymentSiteUrl(req);
  const back = (result: string) => NextResponse.redirect(`${site}/connections?vercel=${result}`, { status: 303 });
  const url = new URL(req.url);
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state) return back("error");
  try {
    const record = await consumeOAuthState(state, "vercel");
    if (!record) return back("expired");
    const install = await exchangeVercelCode(code, `${site}/api/integrations/vercel/callback`);
    await saveVercelConnection(record.uid, install.installationId, install.teamId);
    return back("connected");
  } catch {
    return back("error");
  }
}
