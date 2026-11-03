import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { killSwitchRoute, isAdminPath } from "../lib/kill-switch-paths";
import { middleware } from "../middleware";

const req = (path: string) => new NextRequest(`https://audityxe.xyz${path}`);
const status = (path: string) => { const r = middleware(req(path)); return { status: r.status, rewritten: r.headers.get("x-middleware-rewrite") }; };

// ---- pure routing table
for (const p of ["/admin", "/admin/users", "/admin/retention", "/api/admin/users", "/api/admin/session", "/api/admin/payments/abc", "/api/admin"]) assert.equal(killSwitchRoute(p), "pass", `${p} must stay up`);
for (const p of ["/login", "/sitemap.xml", "/robots.txt", "/llms.txt", "/llms-full.txt", "/maintenance", "/api/cron/retention", "/api/cron/cleanup-jobs"]) assert.equal(killSwitchRoute(p), "pass", `${p} must stay up`);
for (const p of ["/", "/pricing", "/downloads", "/cli", "/account", "/settings", "/register"]) assert.equal(killSwitchRoute(p), "block-page", `${p} must be in maintenance`);
for (const p of ["/api/audit", "/api/audit/start", "/api/cli/whoami", "/api/account/api-keys", "/api/payments/nowpayments/ipn", "/api/pricing"]) assert.equal(killSwitchRoute(p), "block-api", `${p} must return 503`);
// look-alikes don't slip through
for (const p of ["/administrator", "/adminx/users", "/api/administrator", "/api/adminx", "/loginx", "/api/cronx", "/admin.evil/x"]) assert.notEqual(killSwitchRoute(p), "pass", `${p} must NOT be exempt`);
assert.ok(isAdminPath("/admin/") && !isAdminPath("/admins"));

// ---- the real middleware, kill switch OFF: nothing changes
delete process.env.AUDITYXE_KILL_SWITCH;
for (const p of ["/", "/admin", "/api/audit"]) assert.equal(status(p).status, 200);

// ---- the real middleware, kill switch ON
process.env.AUDITYXE_KILL_SWITCH = "1";
for (const p of ["/admin", "/admin/users", "/admin/retention", "/api/admin/users", "/login", "/sitemap.xml", "/robots.txt"]) {
  const r = status(p); assert.equal(r.status, 200, `${p} should be served during maintenance`); assert.equal(r.rewritten, null);
}
for (const p of ["/", "/pricing", "/downloads"]) { const r = status(p); assert.equal(r.status, 503, p); assert.ok(r.rewritten?.endsWith("/maintenance"), `${p} should rewrite to /maintenance`); }
for (const p of ["/api/audit", "/api/cli/whoami", "/api/account/api-keys"]) { const r = middleware(req(p)); assert.equal(r.status, 503); }
(async () => {
  const api = middleware(req("/api/audit")); assert.equal((await api.json()).killSwitch, true);
  delete process.env.AUDITYXE_KILL_SWITCH;
  console.log("kill switch tests passed (admin area, sign-in, crawler files and cron stay up; everything else is in maintenance)");
})();
