import { NextRequest, NextResponse } from "next/server";
import { isKillSwitchActive, getMaintenanceMessage } from "@/lib/ops";
import { killSwitchRoute } from "@/lib/kill-switch-paths";

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|maintenance$).*)"],
};

export function middleware(req: NextRequest) {
  if (!isKillSwitchActive()) return NextResponse.next();

  // Which paths stay up during maintenance (crawler files, the admin area and
  // its sign-in, cron jobs) is defined in lib/kill-switch-paths.ts.
  const route = killSwitchRoute(req.nextUrl.pathname);
  if (route === "pass") return NextResponse.next();
  if (route === "block-api") {
    return NextResponse.json({ error: getMaintenanceMessage(), killSwitch: true }, { status: 503 });
  }

  const url = req.nextUrl.clone();
  url.pathname = "/maintenance";
  return NextResponse.rewrite(url, { status: 503 });
}
