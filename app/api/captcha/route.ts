import { NextRequest, NextResponse } from "next/server";
import { clientIp, ipSubject } from "@/lib/abuse/core";
import { consumeWindows } from "@/lib/rate-windows";
import { CAPTCHA_ISSUE_LIMITS } from "@/lib/auto-pr-policy";
import { CaptchaUnavailableError, issueCaptcha } from "@/lib/captcha-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/** Issues a fresh captcha challenge. Single use, expires after 5 minutes. Issuance is rate limited per IP. */
export async function GET(req: NextRequest) {
  try {
    const limit = await consumeWindows("captcha-issue", ipSubject(clientIp(req)), CAPTCHA_ISSUE_LIMITS.ip);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many captcha requests. Try again later.", code: "RATE_LIMITED" },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSec) } }
      );
    }
    const issued = await issueCaptcha();
    return NextResponse.json(issued, { status: 200, headers: NO_STORE });
  } catch (err) {
    if (err instanceof CaptchaUnavailableError) {
      return NextResponse.json({ error: "Captcha is not configured.", code: "UNCONFIGURED" }, { status: 503, headers: NO_STORE });
    }
    console.error("[captcha] issue failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not create a captcha. Try again.", code: "UNAVAILABLE" }, { status: 503, headers: NO_STORE });
  }
}
