import { NextRequest, NextResponse } from "next/server";
import { paymentSiteUrl } from "@/lib/payment-site-url";
import { consumeOAuthState } from "@/lib/integrations/oauth-state";
import { exchangeOpenRouterCode, OPENROUTER_BASE_URL, OPENROUTER_DEFAULT_MODEL } from "@/lib/integrations/openrouter";
import { saveByokKey } from "@/lib/user-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OpenRouter redirects here with ?code & ?state. The state is single-use and bound to the user who started. */
export async function GET(req: NextRequest) {
  const site = paymentSiteUrl(req);
  const back = (result: string) => NextResponse.redirect(`${site}/connections?openrouter=${result}`, { status: 303 });
  const url = new URL(req.url);
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state) return back("error");
  try {
    const record = await consumeOAuthState(state, "openrouter");
    if (!record || !record.verifier) return back("expired");
    const key = await exchangeOpenRouterCode(code, record.verifier);
    await saveByokKey(record.uid, key, OPENROUTER_BASE_URL, OPENROUTER_DEFAULT_MODEL);
    return back("connected");
  } catch {
    return back("error");
  }
}
