import { rlConsume } from "./abuse/store";

export interface WindowsResult {
  allowed: boolean;
  retryAfterSec: number;
}

/**
 * Consumes one unit from every [limit, windowSec] window for `name:subject`. Every window
 * is counted even after a denial, so a blocked caller keeps accruing attempts and can't
 * probe the shorter window's reset. The result is denied if any window is over its limit.
 * Firestore errors propagate, so callers fail closed.
 */
export async function consumeWindows(name: string, subject: string, windows: [number, number][]): Promise<WindowsResult> {
  let allowed = true;
  let retryAfterSec = 0;
  for (const [limit, windowSec] of windows) {
    const r = await rlConsume(`${name}:${subject}:${windowSec}`, limit, windowSec);
    if (!r.allowed) {
      allowed = false;
      retryAfterSec = Math.max(retryAfterSec, r.retryAfterSec);
    }
  }
  return { allowed, retryAfterSec };
}
