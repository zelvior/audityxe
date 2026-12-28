import { getGoogleAccessToken, ServiceAccount } from "./google-auth";
import { drainOlderThanDetailed, getDocumentData, setDocumentData } from "./firestore";
import { cleanupUnverifiedUsers } from "./identity-toolkit";
// Shared with the Next.js app (admin API + fallback runner) by relative path, so
// the policy registry, validation and cutoff maths are literally the same code.
import { resolveRetention, cutoffFor, type StoredRetention, type RetentionRunSummary } from "../../lib/retention-core";

export interface Env {
  FIREBASE_PROJECT_ID: string;
  GOOGLE_CLIENT_EMAIL: string;
  /** PEM private key, literal `\n` newlines — same format as the
   * FIREBASE_PRIVATE_KEY secret already used by the Next.js app. */
  GOOGLE_PRIVATE_KEY: string;
  /** Shared secret required on the manual-trigger endpoint (POST /run)
   * — the scheduled() handler itself needs no auth, Cloudflare only
   * invokes it internally on the configured Cron Trigger. */
  CLEANUP_SHARED_SECRET: string;
  /** Same value as the Next.js app's CRON_SECRET. Authorizes the monitoring call. */
  CRON_SECRET?: string;
  /** Public https origin of the Next.js app. Required for the monitoring job. */
  APP_ORIGIN?: string;
}

/** Cron expression (wrangler.toml) for the monitoring job. Every other schedule runs cleanup. */
export const MONITOR_CRON = "0 8 * * *";

/**
 * Triggers the site-monitoring job in the Next.js app. Audits need the app's audit engine, so the
 * Worker calls the app's cron route over HTTPS with the shared CRON_SECRET. The app records each
 * score, sends the push and webhook alerts, and reports what it checked.
 */
export async function runMonitors(env: Env): Promise<{ ok: boolean; status: number; body: unknown }> {
  const origin = (env.APP_ORIGIN || "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/.test(origin)) throw new Error("APP_ORIGIN must be an https origin, e.g. https://example.com");
  if (!env.CRON_SECRET) throw new Error("CRON_SECRET is not set.");
  const res = await fetch(`${origin}/api/cron/monitors`, {
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
    signal: AbortSignal.timeout(290_000),
    redirect: "error",
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { ok: res.ok, status: res.status, body };
}

const MAX_PAGES_PER_POLICY = 20; // 20 x 500 = 10,000 docs per policy per run; a bigger backlog continues next run

/**
 * Policy-driven cleanup. WHAT gets deleted and HOW LONG data is kept is no
 * longer hard-coded here: it comes from the `config/retention` document the
 * admin panel edits (defaults from the shared registry apply when a policy
 * hasn't been customised). Each policy is independent — one failing never
 * stops the rest — and the outcome is written to `config/retention_status`
 * so the admin panel can show the last run.
 */
export async function runCleanup(env: Env, deps: { accessToken?: string } = {}): Promise<RetentionRunSummary> {
  const projectId = env.FIREBASE_PROJECT_ID;
  const accessToken =
    deps.accessToken ||
    (await getGoogleAccessToken({ projectId, clientEmail: env.GOOGLE_CLIENT_EMAIL, privateKey: env.GOOGLE_PRIVATE_KEY } satisfies ServiceAccount));

  let stored: StoredRetention | null = null;
  try {
    stored = (await getDocumentData(projectId, accessToken, "config/retention")) as StoredRetention | null;
  } catch (err) {
    // Can't read the admin's settings: fall back to the registry defaults rather than skipping cleanup.
    console.log("retention config unreadable, using defaults:", err instanceof Error ? err.message : err);
  }
  const cfg = resolveRetention(stored);
  const results: RetentionRunSummary["results"] = {};

  await Promise.allSettled([
    ...cfg.policies.map(async (p) => {
      if (!p.enabled) { results[p.id] = { ok: true, skipped: "disabled" }; return; }
      try {
        const cutoff = cutoffFor(p);
        const r = await drainOlderThanDetailed(projectId, accessToken, p.collection, p.field, cutoff, 500, MAX_PAGES_PER_POLICY, p.fieldType === "timestamp" ? "timestamp" : "string");
        results[p.id] = { ok: true, deleted: r.deleted, ...(r.capped ? { skipped: "more remain — will continue on the next run" } : {}) };
      } catch (err) {
        results[p.id] = { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
      }
    }),
    (async () => {
      if (!cfg.unverifiedUsers.enabled) { results.unverifiedUsers = { ok: true, skipped: "disabled" }; return; }
      try {
        const stats = await cleanupUnverifiedUsers(projectId, accessToken, cfg.unverifiedUsers.ttlDays);
        results.unverifiedUsers = { ok: true, deleted: stats.deleted };
      } catch (err) {
        results.unverifiedUsers = { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
      }
    })(),
  ]);

  const summary: RetentionRunSummary = { ranAt: new Date().toISOString(), source: "worker", results };
  try {
    await setDocumentData(projectId, accessToken, "config/retention_status", summary as unknown as Record<string, unknown>);
  } catch (err) {
    console.log("could not persist retention status:", err instanceof Error ? err.message : err);
  }
  return summary;
}

/**
 * Calls a route on the Next.js app with the shared CRON_SECRET. Used for jobs that need the audit
 * engine, which lives in the app.
 */
export async function callAppCron(env: Env, path: string): Promise<{ ok: boolean; status: number; body: unknown }> {
  const origin = (env.APP_ORIGIN || "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/.test(origin)) throw new Error("APP_ORIGIN must be an https origin, e.g. https://example.com");
  if (!env.CRON_SECRET) throw new Error("CRON_SECRET is not set.");
  const res = await fetch(`${origin}${path}`, {
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
    signal: AbortSignal.timeout(290_000),
    redirect: "error",
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { ok: res.ok, status: res.status, body };
}

/** Cron expression for the Vercel deployment checks: every 4 hours, alongside the cleanup. */
export const VERCEL_CHECK_CRON = "0 */4 * * *";

export default {
  /**
   * HTTP surface, for two purposes only:
   *  - GET /health — a cheap, unauthenticated 200 for UptimeRobot (or
   *    any monitor) to poll. This is NOT "keeping the Worker alive" —
   *    unlike a traditional always-on server, or even Vercel's
   *    serverless functions under sustained idle, a Cloudflare Worker
   *    with a Cron Trigger runs on its own schedule regardless of
   *    whether anything pings it; there's no idle-timeout/cold-sleep
   *    concept to defeat here. This endpoint exists purely so you (or
   *    UptimeRobot) get *alerted* if the Worker itself is ever down or
   *    misconfigured — monitoring, not life support.
   *  - POST /run (with the shared secret) — runs the same cleanup the
   *    Cron Trigger runs, on demand, for manual testing/verification
   *    without waiting for the schedule.
   * Anything else 404s.
   */
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "audityxe-cleanup-worker", time: new Date().toISOString() });
    }

    if (request.method === "POST" && url.pathname === "/run-monitors") {
      const provided = request.headers.get("x-cleanup-secret");
      if (!env.CLEANUP_SHARED_SECRET || provided !== env.CLEANUP_SHARED_SECRET) {
        return Response.json({ error: "Unauthorized." }, { status: 401 });
      }
      try {
        return Response.json(await runMonitors(env));
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : "Monitoring run failed." }, { status: 500 });
      }
    }

    if (request.method === "POST" && url.pathname === "/run") {
      const provided = request.headers.get("x-cleanup-secret");
      if (!env.CLEANUP_SHARED_SECRET || provided !== env.CLEANUP_SHARED_SECRET) {
        return Response.json({ error: "Unauthorized." }, { status: 401 });
      }
      try {
        const result = await runCleanup(env);
        return Response.json(result);
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : "Cleanup failed." }, { status: 500 });
      }
    }

    return Response.json({ error: "Not found. See GET /health or POST /run." }, { status: 404 });
  },

  /** Cloudflare invokes this directly on the Cron Trigger schedule
   * configured in wrangler.toml — no HTTP request, no external pinger,
   * involved at all. */
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === MONITOR_CRON) {
      ctx.waitUntil(
        runMonitors(env)
          .then((r) => console.log(JSON.stringify({ job: "monitors", ...r })))
          .catch((err) => console.log(JSON.stringify({ job: "monitors", ok: false, error: err instanceof Error ? err.message : String(err) })))
      );
      return;
    }
    if (event.cron === VERCEL_CHECK_CRON) {
      ctx.waitUntil(
        callAppCron(env, "/api/cron/vercel-deployments")
          .then((r) => console.log(JSON.stringify({ job: "vercel-deployments", ...r })))
          .catch((err) => console.log(JSON.stringify({ job: "vercel-deployments", ok: false, error: err instanceof Error ? err.message : String(err) })))
      );
    }
    ctx.waitUntil(
      runCleanup(env).then((result) => {
        // Cloudflare's dashboard captures console output from scheduled
        // invocations under Logs — this is the only "visibility" a cron
        // run has, since there's no HTTP response to return anything in.
        console.log(JSON.stringify(result));
      })
    );
  },
};
