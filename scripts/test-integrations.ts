import assert from "node:assert/strict";
import { createCodeVerifier, codeChallengeS256, createOAuthStateId } from "../lib/pkce";
import { shouldCheckDeployment, deploymentHost, deploymentAuditUrl } from "../lib/vercel-checks";
import { buildOpenRouterAuthUrl, OPENROUTER_BASE_URL } from "../lib/integrations/openrouter";
import { buildVercelInstallUrl, buildTokenBody, buildClientCredentialsBody, isSafeVercelId } from "../lib/integrations/vercel";

// RFC 7636, appendix B: the verifier and challenge must match exactly.
assert.equal(
  codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
  "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  "S256 challenge matches the RFC 7636 example"
);
const v = createCodeVerifier();
assert.ok(v.length >= 43 && v.length <= 128 && /^[A-Za-z0-9_-]+$/.test(v), "verifier is valid");
assert.notEqual(createCodeVerifier(), v, "verifiers are random");
assert.ok(createOAuthStateId().length >= 32, "state is long enough to be unguessable");

// Deployment checks run only on a new production deployment.
assert.equal(shouldCheckDeployment(null, "dpl_new"), true, "first deployment is checked");
assert.equal(shouldCheckDeployment("dpl_old", "dpl_old"), false, "same deployment is not checked twice");
assert.equal(shouldCheckDeployment("dpl_old", "dpl_new"), true, "a newer deployment is checked");
assert.equal(shouldCheckDeployment("dpl_old", null), false, "no ready deployment, nothing to check");

assert.equal(deploymentHost({ uid: "d", hosts: ["shop.example.com", "d-abc.vercel.app"] }), "shop.example.com");
assert.equal(deploymentHost({ uid: "d", hosts: ["localhost", "10.0.0.5", "single"] }), null, "internal and malformed hosts rejected");
assert.equal(deploymentHost({ uid: "d", hosts: ["MY.Site.dev"] }), "my.site.dev", "hosts are lowercased");
assert.equal(deploymentAuditUrl("shop.example.com"), "https://shop.example.com/");

// OpenRouter authorization URL carries PKCE and state, and the callback is the app's own origin.
const or = new URL(buildOpenRouterAuthUrl({ callbackUrl: "https://audityxe.xyz/api/integrations/openrouter/callback", challenge: "abc", state: "st" }));
assert.equal(or.origin + or.pathname, "https://openrouter.ai/auth");
assert.equal(or.searchParams.get("code_challenge_method"), "S256");
assert.equal(or.searchParams.get("code_challenge"), "abc");
assert.equal(or.searchParams.get("state"), "st");
assert.equal(or.searchParams.get("callback_url"), "https://audityxe.xyz/api/integrations/openrouter/callback");
assert.equal(OPENROUTER_BASE_URL, "https://openrouter.ai/api/v1");

// Vercel install URL and token body.
const vi = new URL(buildVercelInstallUrl("audityxe", "st"));
assert.equal(vi.origin, "https://vercel.com");
assert.equal(vi.pathname, "/integrations/audityxe/new");
assert.equal(vi.searchParams.get("state"), "st");
assert.throws(() => buildVercelInstallUrl("bad slug!", "st"), "slug must be a plain identifier");
const body = buildTokenBody({ clientId: "cid", clientSecret: "sec", code: "code1", redirectUri: "https://audityxe.xyz/api/integrations/vercel/callback" });
assert.equal(body.get("grant_type"), null, "install token exchange sends client credentials and code only");
assert.equal(body.get("client_id"), "cid");
assert.equal(body.get("code"), "code1");
assert.equal(isSafeVercelId("prj_abc123"), true);
assert.equal(isSafeVercelId("prj abc"), false, "ids with spaces are rejected");
assert.equal(isSafeVercelId("../etc"), false, "path traversal is rejected");

// Short-lived tokens: client_credentials with the installation id, and never a scope parameter.
const cc = buildClientCredentialsBody("icfg_abc123");
assert.equal(cc.get("grant_type"), "client_credentials");
assert.equal(cc.get("installation_id"), "icfg_abc123");
assert.equal(cc.has("scope"), false, "scope is not sent; the install approves it");
assert.equal(cc.has("client_secret"), false, "credentials go in the Basic header, not the body");

console.log("integration tests passed");
