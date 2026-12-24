import assert from "node:assert/strict";
import {
  registerClient, validateAuthorizationRequest, issueAuthorizationCode, exchangeAuthorizationCode,
  refreshAccessToken, revokeToken, verifyAccessToken, pkceChallengeFor, hashSecret, newSecret,
  validateRedirectUri, buildRedirect, protectedResourceMetadata, authorizationServerMetadata,
  OAuthError, TokenError, ACCESS_TOKEN_TTL_MS, REFRESH_TOKEN_TTL_MS, CODE_TTL_MS,
  type Clock, type OAuthStore,
} from "../lib/mcp-oauth";
import { createMemoryOAuthStore, createMemoryRateStore } from "../lib/mcp-oauth-store";
import { hitRateLimit, LIMITS, rateLimitHeaders } from "../lib/mcp-ratelimit";
import { handleGatewayRequest, resourceMetadataUrl, type GatewayDeps } from "../lib/mcp-gateway";
import { pickAuthorizationParams, consentErrorRedirect } from "../lib/oauth-consent";
import { OAUTH_ISSUER, MCP_RESOURCE } from "../lib/mcp-config";

const RESOURCE = MCP_RESOURCE;
const REDIRECT = "http://localhost:6274/oauth/callback";
const SAFE_REDIRECT = "https://client.example.com/cb";
const VERIFIER = "a".repeat(20) + "b".repeat(20) + "c".repeat(10); // 50 chars, valid PKCE verifier alphabet

function clockAt(start = 1_000_000) {
  const c = { t: start, now() { return this.t; }, advance(ms: number) { this.t += ms; } };
  return c as Clock & { t: number; advance(ms: number): void };
}

async function expectOAuthError(p: Promise<unknown>, code: string, redirectable?: boolean) {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof OAuthError, `expected OAuthError, got ${String(err)}`);
    assert.equal(err.code, code);
    if (redirectable !== undefined) assert.equal(err.redirectable, redirectable, `redirectable for ${code}`);
    return err;
  }
  assert.fail(`expected ${code} to be thrown`);
}

async function registerTestClient(store: OAuthStore, redirect = SAFE_REDIRECT) {
  const reg = await registerClient(store, { client_name: "Test Client", redirect_uris: [redirect] });
  return reg.client_id as string;
}

function authParams(clientId: string, overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: SAFE_REDIRECT,
    code_challenge: pkceChallengeFor(VERIFIER),
    code_challenge_method: "S256",
    state: "xyz",
    resource: RESOURCE,
  };
  for (const [k, v] of Object.entries(overrides)) base[k] = v;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined) out[k] = v;
  return out;
}

async function runFlow(store: OAuthStore, clock: Clock, clientId: string, uid = "user-1") {
  const approved = await validateAuthorizationRequest(store, authParams(clientId), RESOURCE);
  const code = await issueAuthorizationCode(store, approved, uid, clock);
  return exchangeAuthorizationCode(store, {
    grant_type: "authorization_code", code, client_id: clientId,
    redirect_uri: SAFE_REDIRECT, code_verifier: VERIFIER, resource: RESOURCE,
  }, RESOURCE, clock);
}

async function run() {
  // ---------- metadata ----------
  {
    const pr = protectedResourceMetadata(OAUTH_ISSUER, RESOURCE);
    assert.equal(pr.resource, RESOURCE);
    assert.deepEqual(pr.authorization_servers, [OAUTH_ISSUER]);
    assert.deepEqual(pr.bearer_methods_supported, ["header"]);
    const as = authorizationServerMetadata(OAUTH_ISSUER);
    assert.equal(as.issuer, OAUTH_ISSUER);
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(as.token_endpoint_auth_methods_supported, ["none"]);
    assert.deepEqual(as.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.ok(!as.grant_types_supported.includes("client_credentials"));
    assert.ok(!as.grant_types_supported.includes("implicit"));
    assert.ok(as.authorization_endpoint.startsWith(OAUTH_ISSUER));
    assert.ok(as.token_endpoint.startsWith(OAUTH_ISSUER));
    assert.ok(as.registration_endpoint.startsWith(OAUTH_ISSUER));
    assert.equal(resourceMetadataUrl(OAUTH_ISSUER), `${OAUTH_ISSUER}/.well-known/oauth-protected-resource/api/mcp`);
    console.log("ok  metadata");
  }

  // ---------- redirect URI rules ----------
  {
    assert.equal(validateRedirectUri("https://a.example.com/cb"), "https://a.example.com/cb");
    assert.equal(validateRedirectUri("http://localhost:6274/cb"), "http://localhost:6274/cb");
    assert.equal(validateRedirectUri("http://127.0.0.1:9/cb"), "http://127.0.0.1:9/cb");
    assert.equal(validateRedirectUri("http://[::1]:9/cb"), "http://[::1]:9/cb");
    for (const bad of [
      "http://evil.example.com/cb", "javascript:alert(1)", "https://a.example.com/cb#frag",
      "https://user:pw@a.example.com/cb", "not a url", "", "data:text/html,hi", "ftp://a.example.com/x",
    ]) {
      assert.throws(() => validateRedirectUri(bad), (e: unknown) => e instanceof OAuthError && e.code === "invalid_redirect_uri", `should reject ${bad}`);
    }
    assert.throws(() => validateRedirectUri(42 as unknown));
    assert.throws(() => validateRedirectUri("https://a.example.com/" + "x".repeat(2100)));
    console.log("ok  redirect URI rules");
  }

  // ---------- dynamic client registration ----------
  {
    const store = createMemoryOAuthStore();
    const reg = await registerClient(store, { client_name: "Claude\u0000 <b>Desktop</b>\n", redirect_uris: [SAFE_REDIRECT, SAFE_REDIRECT] });
    assert.match(String(reg.client_id), /^axmcp_[a-f0-9]{32}$/);
    assert.equal(reg.token_endpoint_auth_method, "none");
    assert.deepEqual(reg.redirect_uris, [SAFE_REDIRECT], "duplicates removed");
    assert.equal(reg.client_name, "Claude <b>Desktop</b>", "control characters stripped");
    const stored = await store.getClient(String(reg.client_id));
    assert.ok(stored, "client stored");

    await expectOAuthError(registerClient(store, { redirect_uris: [] }), "invalid_redirect_uri");
    await expectOAuthError(registerClient(store, {}), "invalid_redirect_uri");
    await expectOAuthError(registerClient(store, { redirect_uris: ["http://evil.example.com/cb"] }), "invalid_redirect_uri");
    await expectOAuthError(registerClient(store, { redirect_uris: Array.from({ length: 11 }, (_, i) => `https://a${i}.example.com/cb`) }), "invalid_redirect_uri");
    await expectOAuthError(registerClient(store, { redirect_uris: [SAFE_REDIRECT], grant_types: ["client_credentials"] }), "invalid_client_metadata");
    await expectOAuthError(registerClient(store, { redirect_uris: [SAFE_REDIRECT], response_types: ["token"] }), "invalid_client_metadata");
    await expectOAuthError(registerClient(store, { redirect_uris: [SAFE_REDIRECT], token_endpoint_auth_method: "client_secret_basic" }), "invalid_client_metadata");
    await expectOAuthError(registerClient(store, { redirect_uris: [SAFE_REDIRECT], client_name: "x".repeat(101) }), "invalid_client_metadata");
    await expectOAuthError(registerClient(store, "not an object"), "invalid_client_metadata");
    await expectOAuthError(registerClient(store, []), "invalid_client_metadata");
    console.log("ok  dynamic client registration");
  }

  // ---------- authorization request validation ----------
  {
    const store = createMemoryOAuthStore();
    const cid = await registerTestClient(store);

    // Unknown client, or a redirect_uri not registered for this client: never redirect (open-redirector guard).
    await expectOAuthError(validateAuthorizationRequest(store, authParams("axmcp_nope"), RESOURCE), "invalid_client", false);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { redirect_uri: "https://evil.example.com/cb" }), RESOURCE), "invalid_redirect_uri", false);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { redirect_uri: undefined }), RESOURCE), "invalid_redirect_uri", false);

    // Once the redirect is verified, errors go back to it.
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { response_type: "token" }), RESOURCE), "unsupported_response_type", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { code_challenge: undefined }), RESOURCE), "invalid_request", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { code_challenge: "short" }), RESOURCE), "invalid_request", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { code_challenge_method: "plain" }), RESOURCE), "invalid_request", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { code_challenge_method: undefined }), RESOURCE), "invalid_request", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { resource: "https://other.example/mcp" }), RESOURCE), "invalid_target", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { scope: "mcp admin" }), RESOURCE), "invalid_scope", true);
    await expectOAuthError(validateAuthorizationRequest(store, authParams(cid, { state: "s".repeat(600) }), RESOURCE), "invalid_request", true);

    const ok = await validateAuthorizationRequest(store, authParams(cid), RESOURCE);
    assert.equal(ok.scope, "mcp");
    assert.equal(ok.state, "xyz");
    const noResource = await validateAuthorizationRequest(store, authParams(cid, { resource: undefined }), RESOURCE);
    assert.equal(noResource.resource, RESOURCE, "resource defaults to this server");

    assert.equal(buildRedirect("https://c.example/cb?x=1", { code: "abc", state: "s" }), "https://c.example/cb?x=1&code=abc&state=s");
    assert.equal(buildRedirect(SAFE_REDIRECT, { error: "access_denied", state: null }), `${SAFE_REDIRECT}?error=access_denied`);
    console.log("ok  authorization request validation");
  }

  // ---------- full authorization-code + PKCE flow ----------
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const tokens = await runFlow(store, clock, cid);
    assert.match(tokens.access_token, /^[A-Za-z0-9_-]{40,}$/);
    assert.notEqual(tokens.access_token, tokens.refresh_token);
    assert.equal(tokens.token_type, "Bearer");
    assert.equal(tokens.expires_in, ACCESS_TOKEN_TTL_MS / 1000);
    assert.equal(tokens.scope, "mcp");

    // Only hashes are stored, never the raw secret.
    const raw = JSON.stringify([...store._tokens.values()]);
    assert.ok(!raw.includes(tokens.access_token) && !raw.includes(tokens.refresh_token), "raw tokens are not stored");
    assert.ok(store._tokens.has(hashSecret(tokens.access_token)));

    const v = await verifyAccessToken(store, tokens.access_token, RESOURCE, clock);
    assert.equal(v.uid, "user-1");
    assert.equal(v.clientId, cid);
    console.log("ok  auth code + PKCE happy path");
  }

  // ---------- code single-use, expiry, binding ----------
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const approved = await validateAuthorizationRequest(store, authParams(cid), RESOURCE);
    const code = await issueAuthorizationCode(store, approved, "user-1", clock);
    const form = { grant_type: "authorization_code", code, client_id: cid, redirect_uri: SAFE_REDIRECT, code_verifier: VERIFIER, resource: RESOURCE };
    await exchangeAuthorizationCode(store, form, RESOURCE, clock);
    await expectOAuthError(exchangeAuthorizationCode(store, form, RESOURCE, clock), "invalid_grant");
    console.log("ok  code is single-use");
  }
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const approved = await validateAuthorizationRequest(store, authParams(cid), RESOURCE);
    const code = await issueAuthorizationCode(store, approved, "user-1", clock);
    clock.advance(CODE_TTL_MS + 1);
    await expectOAuthError(exchangeAuthorizationCode(store, { grant_type: "authorization_code", code, client_id: cid, redirect_uri: SAFE_REDIRECT, code_verifier: VERIFIER }, RESOURCE, clock), "invalid_grant");
    console.log("ok  code expires after 60 s");
  }
  {
    // A wrong verifier burns the code, so an intercepted code gets only one attempt.
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const approved = await validateAuthorizationRequest(store, authParams(cid), RESOURCE);
    const code = await issueAuthorizationCode(store, approved, "user-1", clock);
    const good = { grant_type: "authorization_code", code, client_id: cid, redirect_uri: SAFE_REDIRECT, code_verifier: VERIFIER };
    await expectOAuthError(exchangeAuthorizationCode(store, { ...good, code_verifier: "z".repeat(50) }, RESOURCE, clock), "invalid_grant");
    await expectOAuthError(exchangeAuthorizationCode(store, good, RESOURCE, clock), "invalid_grant");
    console.log("ok  wrong PKCE verifier burns the code");
  }
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const other = await registerTestClient(store, "https://other.example.com/cb");
    const approved = await validateAuthorizationRequest(store, authParams(cid), RESOURCE);
    const mk = async () => issueAuthorizationCode(store, approved, "user-1", clock);
    const base = (code: string, over: Record<string, string> = {}) => ({ grant_type: "authorization_code", code, client_id: cid, redirect_uri: SAFE_REDIRECT, code_verifier: VERIFIER, ...over });
    await expectOAuthError(exchangeAuthorizationCode(store, base(await mk(), { client_id: other }), RESOURCE, clock), "invalid_grant");
    await expectOAuthError(exchangeAuthorizationCode(store, base(await mk(), { redirect_uri: "https://x.example.com/cb" }), RESOURCE, clock), "invalid_grant");
    await expectOAuthError(exchangeAuthorizationCode(store, base(await mk(), { resource: "https://other/mcp" }), RESOURCE, clock), "invalid_target");
    await expectOAuthError(exchangeAuthorizationCode(store, base(await mk(), { code_verifier: "short" }), RESOURCE, clock), "invalid_request");
    await expectOAuthError(exchangeAuthorizationCode(store, base("bogus-code"), RESOURCE, clock), "invalid_grant");
    await expectOAuthError(exchangeAuthorizationCode(store, { ...base(await mk()), grant_type: "refresh_token" }, RESOURCE, clock), "unsupported_grant_type");
    await expectOAuthError(exchangeAuthorizationCode(store, base(await mk(), { client_id: "" }), RESOURCE, clock), "invalid_request");
    console.log("ok  code bound to client, redirect URI, resource, PKCE");
  }

  // ---------- refresh tokens ----------
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const t1 = await runFlow(store, clock, cid);
    clock.advance(ACCESS_TOKEN_TTL_MS + 1);
    const rotated = await refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t1.refresh_token, client_id: cid }, clock);
    assert.notEqual(rotated.refresh_token, t1.refresh_token, "refresh token rotates");
    assert.notEqual(rotated.access_token, t1.access_token);
    await verifyAccessToken(store, rotated.access_token, RESOURCE, clock);

    // Reusing the old refresh token must revoke the whole family, including the new refresh token.
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t1.refresh_token, client_id: cid }, clock), "invalid_grant");
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: rotated.refresh_token, client_id: cid }, clock), "invalid_grant");
    await assert.rejects(verifyAccessToken(store, rotated.access_token, RESOURCE, clock), TokenError);
    console.log("ok  refresh rotation and reuse detection");
  }
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const t = await runFlow(store, clock, cid);
    clock.advance(REFRESH_TOKEN_TTL_MS + 1);
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: cid }, clock), "invalid_grant");
    console.log("ok  refresh token expires after 30 days");
  }
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const other = await registerTestClient(store, "https://other.example.com/cb");
    const t = await runFlow(store, clock, cid);
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: other }, clock), "invalid_grant");
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: "nope", client_id: cid }, clock), "invalid_grant");
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t.access_token, client_id: cid }, clock), "invalid_grant");
    await expectOAuthError(refreshAccessToken(store, { grant_type: "authorization_code", refresh_token: t.refresh_token, client_id: cid }, clock), "unsupported_grant_type");
    console.log("ok  refresh token bound to client, wrong kind rejected");
  }
  {
    // A banned or suspended user cannot refresh. Their session is revoked on the spot.
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const t = await runFlow(store, clock, cid);
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: cid }, clock, async () => false), "invalid_grant");
    await assert.rejects(verifyAccessToken(store, t.access_token, RESOURCE, clock), TokenError);
    console.log("ok  moderation block revokes session on refresh");
  }

  // ---------- revocation and resource checks ----------
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const t = await runFlow(store, clock, cid);
    await revokeToken(store, t.refresh_token);
    await revokeToken(store, "never-issued"); // must not throw
    await assert.rejects(verifyAccessToken(store, t.access_token, RESOURCE, clock), TokenError);
    await expectOAuthError(refreshAccessToken(store, { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: cid }, clock), "invalid_grant");
    console.log("ok  revocation revokes the family and never leaks existence");
  }
  {
    const store = createMemoryOAuthStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const t = await runFlow(store, clock, cid);
    await assert.rejects(verifyAccessToken(store, t.access_token, "https://other.example/mcp", clock), /different resource/);
    await assert.rejects(verifyAccessToken(store, t.refresh_token, RESOURCE, clock), TokenError, "refresh token is not an access token");
    await assert.rejects(verifyAccessToken(store, "garbage", RESOURCE, clock), TokenError);
    clock.advance(ACCESS_TOKEN_TTL_MS + 1);
    await assert.rejects(verifyAccessToken(store, t.access_token, RESOURCE, clock), /expired/);
    console.log("ok  access tokens checked for kind, resource, and expiry");
  }

  // ---------- consent helpers ----------
  {
    const store = createMemoryOAuthStore();
    const cid = await registerTestClient(store);
    const picked = pickAuthorizationParams({ client_id: cid, redirect_uri: SAFE_REDIRECT, evil: "x", state: 5 as unknown as string });
    assert.equal("evil" in picked, false, "unknown fields dropped");
    assert.equal("state" in picked, false, "non-string values dropped");
    const bad = authParams(cid, { code_challenge_method: "plain" });
    const validationError = await validateAuthorizationRequest(store, bad, RESOURCE).then(() => null, (e) => e);
    assert.ok(validationError instanceof OAuthError);
    const redirect = consentErrorRedirect(validationError, bad);
    assert.match(redirect || "", /^https:\/\/client\.example\.com\/cb\?error=invalid_request&error_description=.*&state=xyz$/);
    assert.equal(consentErrorRedirect(new OAuthError("invalid_client", "x", false), bad), null, "untrusted errors never redirect");
    console.log("ok  consent helpers");
  }

  // ---------- rate limiting ----------
  {
    const rate = createMemoryRateStore();
    const now = 5_000_000;
    const lim = { name: "t", limit: 3, windowMs: 60_000 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit(rate, lim, "ip-a", now));
    assert.deepEqual(results.map((r) => r.allowed), [true, true, true, false]);
    assert.equal(results[3].remaining, 0);
    assert.ok(results[3].resetSeconds >= 1 && results[3].resetSeconds <= 60);
    assert.equal((await hitRateLimit(rate, lim, "ip-b", now)).allowed, true, "subjects are independent");
    assert.equal((await hitRateLimit(rate, lim, "ip-a", now + 60_000)).allowed, true, "window resets");
    const h = rateLimitHeaders(results[0]);
    assert.equal(h["RateLimit-Limit"], "3");
    assert.equal(h["RateLimit-Remaining"], "2");
    assert.ok(Number(h["RateLimit-Reset"]) >= 1);
    assert.ok(LIMITS.mcpIp.limit > 0 && LIMITS.oauthTokenIp.limit > 0 && LIMITS.oauthRegisterIp.limit > 0 && LIMITS.mcpUser.limit > 0);
    console.log("ok  rate limiter");
  }

  // ---------- gateway ----------
  {
    const store = createMemoryOAuthStore();
    const rate = createMemoryRateStore();
    const clock = clockAt();
    const cid = await registerTestClient(store);
    const t = await runFlow(store, clock, cid);
    let banned = false;
    let transportCalls = 0;
    const deps: GatewayDeps = {
      store, rate, issuer: OAUTH_ISSUER, resource: RESOURCE, clock,
      ipOf: (req) => req.headers.get("x-test-ip") || "203.0.113.1",
      isUserAllowed: async () => !banned,
    };
    const transport = async () => {
      transportCalls++;
      return new Response("{\"ok\":true}", { status: 200, headers: { "content-type": "application/json" } });
    };
    const req = (headers: Record<string, string> = {}) => new Request(RESOURCE, { method: "POST", headers });

    // No token: 401 with a resource_metadata pointer, so clients can start discovery.
    const anon = await handleGatewayRequest(req(), deps, transport);
    assert.equal(anon.status, 401);
    const wa = anon.headers.get("www-authenticate") || "";
    assert.match(wa, /^Bearer resource_metadata="https:\/\/audityxe\.xyz\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
    assert.match(wa, /scope="mcp"/);
    assert.equal(transportCalls, 0, "transport not reached without a token");

    // Bad token: 401 invalid_token.
    const bad = await handleGatewayRequest(req({ authorization: "Bearer nope" }), deps, transport);
    assert.equal(bad.status, 401);
    assert.match(bad.headers.get("www-authenticate") || "", /error="invalid_token"/);

    // Wrong auth scheme.
    assert.equal((await handleGatewayRequest(req({ authorization: "Basic abc" }), deps, transport)).status, 401);

    // Valid token: reaches the transport, with rate-limit headers.
    const ok = await handleGatewayRequest(req({ authorization: `Bearer ${t.access_token}` }), deps, transport);
    assert.equal(ok.status, 200);
    assert.ok(ok.headers.get("RateLimit-Remaining"));
    assert.equal(transportCalls, 1);

    // Banned after sign-in: rejected and the session is revoked.
    banned = true;
    const bannedRes = await handleGatewayRequest(req({ authorization: `Bearer ${t.access_token}` }), deps, transport);
    assert.equal(bannedRes.status, 401);
    banned = false;
    const afterBan = await handleGatewayRequest(req({ authorization: `Bearer ${t.access_token}` }), deps, transport);
    assert.equal(afterBan.status, 401, "revoked session stays revoked after the ban lifts");

    // Per-IP limit: anonymous flood is cut off before token checks.
    const t2 = await runFlow(store, clock, cid);
    let last: Response | null = null;
    for (let i = 0; i < LIMITS.mcpIp.limit + 1; i++) {
      last = await handleGatewayRequest(req({ authorization: `Bearer ${t2.access_token}`, "x-test-ip": "198.51.100.9" }), deps, transport);
    }
    assert.equal(last!.status, 429);
    assert.ok(last!.headers.get("retry-after"));
    const body = await last!.json() as { error: { code: number } };
    assert.equal(body.error.code, -32029);

    // Per-user limit: one account across many IPs.
    const rate2 = createMemoryRateStore();
    const t3 = await runFlow(store, clock, cid, "user-heavy");
    const deps2: GatewayDeps = { ...deps, rate: rate2, ipOf: (r) => r.headers.get("x-test-ip") || "x" };
    let userLast: Response | null = null;
    for (let i = 0; i < LIMITS.mcpUser.limit + 1; i++) {
      userLast = await handleGatewayRequest(req({ authorization: `Bearer ${t3.access_token}`, "x-test-ip": `10.0.${i % 250}.${i % 7}` }), deps2, transport);
    }
    assert.equal(userLast!.status, 429, "user limit enforced across IPs");
    console.log("ok  gateway: 401 metadata, invalid token, ban revocation, IP and user limits");
  }

  // ---------- fail closed when the backend is unavailable ----------
  {
    const { createMcpRoute } = await import("../lib/mcp-route");
    const route = createMcpRoute(() => { throw new Error("firestore unreachable"); });
    const res = await route.POST(new Request(RESOURCE, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("retry-after"), "30");
    assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
    const body = await res.json() as { error: string; error_description: string };
    assert.equal(body.error, "temporarily_unavailable");
    assert.ok(!JSON.stringify(body).includes("firestore"), "backend details are not leaked");
    console.log("ok  backend outage returns JSON 503, not an open or opaque response");
  }

  // ---------- secret hygiene ----------
  {
    const a = newSecret();
    const b = newSecret();
    assert.notEqual(a, b);
    assert.ok(a.length >= 40);
    assert.equal(hashSecret(a).length, 64);
    assert.equal(CODE_TTL_MS, 60_000);
    console.log("ok  secret generation");
  }

  console.log("\nAll MCP OAuth tests passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
