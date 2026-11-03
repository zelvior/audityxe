/**
 * What stays reachable while the maintenance kill switch (AUDITYXE_KILL_SWITCH=1)
 * is on. Dependency-free so the Edge middleware, the tests and the docs all use
 * ONE definition.
 *
 * The admin area is deliberately NOT affected: the person who has to switch
 * maintenance off (or inspect/repair data during an incident) must always be
 * able to sign in and use /admin. Those routes are still protected by their own
 * guards — a verified Firebase session on the ADMIN_EMAILS list plus the admin
 * password — so exempting them does not open anything to the public.
 */

/** Crawler files: a 503 on these makes Google treat the site as blocked / the sitemap as unreadable. */
const CRAWLER_FILES = new Set(["/sitemap.xml", "/robots.txt", "/llms.txt", "/llms-full.txt"]);

/** Sign-in routes the admin needs to get a session while everything else is in maintenance. */
const SIGN_IN_PATHS = new Set(["/login"]);

export type KillSwitchRoute = "pass" | "block-api" | "block-page";

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/api/admin" || pathname.startsWith("/api/admin/");
}

/** How the kill switch treats a path. "pass" = served normally. */
export function killSwitchRoute(pathname: string): KillSwitchRoute {
  if (CRAWLER_FILES.has(pathname) || pathname === "/maintenance") return "pass";
  if (isAdminPath(pathname) || SIGN_IN_PATHS.has(pathname)) return "pass";
  // Scheduled maintenance jobs authenticate with CRON_SECRET and must keep running.
  if (pathname === "/api/cron" || pathname.startsWith("/api/cron/")) return "pass";
  return pathname.startsWith("/api/") ? "block-api" : "block-page";
}
