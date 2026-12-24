// OAuth 2.1 authorization server for the hosted MCP endpoint (MCP authorization spec, 2025-06-18).
//
// Rules this module enforces:
// - Public clients only (token_endpoint_auth_method "none"); security comes from PKCE (S256).
// - Dynamic client registration (RFC 7591). Redirect URIs must be https, or http to loopback.
// - Redirect URIs match exactly. No fragments, no credentials.
// - Authorization codes are single-use, expire in 60 s, and are burned on any failed exchange.
// - Tokens are bound to a resource (audience, RFC 8707) and only accepted for that resource.
// - Access tokens last 1 hour. Refresh tokens last 30 days and rotate on every use.
//   Reusing a rotated refresh token revokes the whole token family.
// - Only SHA-256 hashes of secrets are stored. Raw codes and tokens are never persisted.
//
// Pure logic with an injected store, so every rule is covered by tests.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 60 * 1000;
export const SCOPE = "mcp";
export const MAX_REDIRECT_URIS = 10;
export const MAX_STATE_LENGTH = 512;
const ALLOWED_GRANTS = ["authorization_code", "refresh_token"];
const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE = /^[A-Za-z0-9\-_]{43}$/;

export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "invalid_token"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "unsupported_response_type"
  | "invalid_scope"
  | "invalid_target"
  | "access_denied"
  | "invalid_redirect_uri"
  | "invalid_client_metadata";

export class OAuthError extends Error {
  constructor(
    public code: OAuthErrorCode,
    message: string,
    /** True when the error may be sent back to the client's redirect_uri. False when the redirect itself is untrusted. */
    public redirectable = false,
    public status = 400
  ) {
    super(message);
  }
}

export interface OAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

export interface AuthCodeRecord {
  codeHash: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  uid: string;
  scope: string;
  expiresAt: number;
}

export interface TokenRecord {
  tokenHash: string;
  kind: "access" | "refresh";
  clientId: string;
  uid: string;
  scope: string;
  resource: string;
  familyId: string;
  expiresAt: number;
  used: boolean;
  revoked: boolean;
  createdAt: number;
}

export interface OAuthStore {
  putClient(client: OAuthClient): Promise<void>;
  getClient(clientId: string): Promise<OAuthClient | null>;
  putCode(code: AuthCodeRecord): Promise<void>;
  /** Atomically reads and deletes a code, so it can be used once even under concurrent requests. */
  takeCode(codeHash: string): Promise<AuthCodeRecord | null>;
  putToken(token: TokenRecord): Promise<void>;
  getToken(tokenHash: string): Promise<TokenRecord | null>;
  /** Atomically marks a refresh token as used. Returns false if it was already used. */
  markUsed(tokenHash: string): Promise<boolean>;
  /** Revokes every access and refresh token in a family. */
  revokeFamily(familyId: string): Promise<void>;
}

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export function newSecret(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** RFC 7636 S256: BASE64URL(SHA256(verifier)). */
export function pkceChallengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ---------- metadata ----------

export function protectedResourceMetadata(issuer: string, resource: string) {
  return {
    resource,
    authorization_servers: [issuer],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Audityxe MCP server",
    resource_documentation: `${issuer}/mcp`,
  };
}

export function authorizationServerMetadata(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    grant_types_supported: ALLOWED_GRANTS,
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
  };
}

// ---------- dynamic client registration ----------

/** Redirect URIs: https, or http to a loopback host. No fragments, no userinfo. Returned unchanged so exact matching works. */
export function validateRedirectUri(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) {
    throw new OAuthError("invalid_redirect_uri", "Redirect URI is missing or too long.");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OAuthError("invalid_redirect_uri", "Redirect URI is not a valid URL.");
  }
  if (url.hash || url.username || url.password) {
    throw new OAuthError("invalid_redirect_uri", "Redirect URI must not contain a fragment or credentials.");
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol === "https:" || (url.protocol === "http:" && loopback)) return raw;
  throw new OAuthError("invalid_redirect_uri", "Redirect URI must use https, or http on localhost.");
}

function cleanClientName(raw: unknown): string {
  if (raw === undefined || raw === null) return "MCP client";
  if (typeof raw !== "string") throw new OAuthError("invalid_client_metadata", "client_name must be a string.");
  // Strip control characters so the consent screen cannot be spoofed with hidden text.
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (cleaned.length === 0) return "MCP client";
  if (cleaned.length > 100) throw new OAuthError("invalid_client_metadata", "client_name is too long.");
  return cleaned;
}

export async function registerClient(
  store: OAuthStore,
  body: unknown,
  clock: Clock = systemClock
): Promise<Record<string, unknown>> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new OAuthError("invalid_client_metadata", "Request body must be a JSON object.");
  }
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.redirect_uris) || b.redirect_uris.length === 0) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be a non-empty array.");
  }
  if (b.redirect_uris.length > MAX_REDIRECT_URIS) {
    throw new OAuthError("invalid_redirect_uri", `At most ${MAX_REDIRECT_URIS} redirect URIs are allowed.`);
  }
  const redirectUris = [...new Set(b.redirect_uris.map(validateRedirectUri))];

  const grants = b.grant_types === undefined ? ["authorization_code"] : b.grant_types;
  if (!Array.isArray(grants) || grants.some((g) => typeof g !== "string" || !ALLOWED_GRANTS.includes(g))) {
    throw new OAuthError("invalid_client_metadata", "Unsupported grant_types.");
  }
  if (b.response_types !== undefined && JSON.stringify(b.response_types) !== JSON.stringify(["code"])) {
    throw new OAuthError("invalid_client_metadata", "response_types must be [\"code\"].");
  }
  if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== "none") {
    throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none) are supported.");
  }

  const clientId = `axmcp_${randomBytes(16).toString("hex")}`;
  const createdAt = clock.now();
  const clientName = cleanClientName(b.client_name);
  await store.putClient({ clientId, clientName, redirectUris, createdAt });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(createdAt / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grants,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

// ---------- authorization request ----------

export interface AuthorizationParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

export interface ValidatedAuthorization {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  state: string | null;
  scope: string;
}

export async function validateAuthorizationRequest(
  store: OAuthStore,
  params: AuthorizationParams,
  resource: string
): Promise<ValidatedAuthorization> {
  // Until the client and redirect URI are verified, errors must NOT redirect. Otherwise this
  // endpoint becomes an open redirector.
  const clientId = params.client_id ?? "";
  const client = clientId ? await store.getClient(clientId) : null;
  if (!client) throw new OAuthError("invalid_client", "Unknown client_id.", false, 400);
  const redirectUri = params.redirect_uri ?? "";
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uri does not match a registered URI for this client.", false, 400);
  }

  // From here on, errors go back to the verified redirect_uri.
  const state = params.state ?? null;
  const fail = (code: OAuthErrorCode, message: string) => new OAuthError(code, message, true, 302);
  if (state !== null && state.length > MAX_STATE_LENGTH) throw fail("invalid_request", "state is too long.");
  if (params.response_type !== "code") throw fail("unsupported_response_type", "Only response_type=code is supported.");
  if (!params.code_challenge || !PKCE_CHALLENGE.test(params.code_challenge)) {
    throw fail("invalid_request", "A valid PKCE code_challenge is required.");
  }
  if (params.code_challenge_method !== "S256") throw fail("invalid_request", "code_challenge_method must be S256.");
  if (params.resource !== undefined && params.resource !== resource) {
    throw fail("invalid_target", "resource does not match this MCP server.");
  }
  const scope = params.scope && params.scope.trim() ? params.scope.trim() : SCOPE;
  if (scope.split(" ").some((s) => s !== SCOPE)) throw fail("invalid_scope", `Only the "${SCOPE}" scope is supported.`);

  return { client, redirectUri, codeChallenge: params.code_challenge, resource, state, scope: SCOPE };
}

/** Builds the redirect back to the client, keeping any query string already on redirect_uri. */
export function buildRedirect(redirectUri: string, values: Record<string, string | null>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(values)) if (v !== null) url.searchParams.set(k, v);
  return url.toString();
}

/** Called after the signed-in user approves. Issues a single-use code. */
export async function issueAuthorizationCode(
  store: OAuthStore,
  approved: ValidatedAuthorization,
  uid: string,
  clock: Clock = systemClock
): Promise<string> {
  const code = newSecret();
  await store.putCode({
    codeHash: hashSecret(code),
    clientId: approved.client.clientId,
    redirectUri: approved.redirectUri,
    codeChallenge: approved.codeChallenge,
    resource: approved.resource,
    uid,
    scope: approved.scope,
    expiresAt: clock.now() + CODE_TTL_MS,
  });
  return code;
}

// ---------- token endpoint ----------

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

async function issueTokenPair(
  store: OAuthStore,
  p: { clientId: string; uid: string; scope: string; resource: string; familyId: string },
  clock: Clock
): Promise<TokenResponse> {
  const now = clock.now();
  const access = newSecret();
  const refresh = newSecret();
  const base = { clientId: p.clientId, uid: p.uid, scope: p.scope, resource: p.resource, familyId: p.familyId, used: false, revoked: false, createdAt: now };
  await store.putToken({ ...base, tokenHash: hashSecret(access), kind: "access", expiresAt: now + ACCESS_TOKEN_TTL_MS });
  await store.putToken({ ...base, tokenHash: hashSecret(refresh), kind: "refresh", expiresAt: now + REFRESH_TOKEN_TTL_MS });
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refresh,
    scope: p.scope,
  };
}

function invalidGrant(message: string): OAuthError {
  return new OAuthError("invalid_grant", message, false, 400);
}

function requireString(form: Record<string, unknown>, key: string): string {
  const v = form[key];
  if (typeof v !== "string" || v.length === 0) throw new OAuthError("invalid_request", `${key} is required.`);
  return v;
}

export async function exchangeAuthorizationCode(
  store: OAuthStore,
  form: Record<string, unknown>,
  resource: string,
  clock: Clock = systemClock
): Promise<TokenResponse> {
  if (form.grant_type !== "authorization_code") throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code.");
  const code = requireString(form, "code");
  const clientId = requireString(form, "client_id");
  const redirectUri = requireString(form, "redirect_uri");
  const verifier = requireString(form, "code_verifier");
  if (!PKCE_VERIFIER.test(verifier)) throw new OAuthError("invalid_request", "code_verifier is malformed.");
  if (form.resource !== undefined && form.resource !== resource) throw new OAuthError("invalid_target", "resource does not match this MCP server.");

  // Take the code first. Even a failed exchange burns it, so a guessed or intercepted code gets one try.
  const record = await store.takeCode(hashSecret(code));
  if (!record) throw invalidGrant("Authorization code is invalid or has already been used.");
  if (record.expiresAt <= clock.now()) throw invalidGrant("Authorization code has expired.");
  if (record.clientId !== clientId) throw invalidGrant("Authorization code was issued to a different client.");
  if (record.redirectUri !== redirectUri) throw invalidGrant("redirect_uri does not match the authorization request.");
  if (record.resource !== resource) throw invalidGrant("Authorization code is not valid for this resource.");
  if (!safeEqual(pkceChallengeFor(verifier), record.codeChallenge)) throw invalidGrant("PKCE verification failed.");

  return issueTokenPair(store, { clientId, uid: record.uid, scope: record.scope, resource, familyId: newSecret(16) }, clock);
}

export async function refreshAccessToken(
  store: OAuthStore,
  form: Record<string, unknown>,
  clock: Clock = systemClock,
  isUserAllowed: (uid: string) => Promise<boolean> = async () => true
): Promise<TokenResponse> {
  if (form.grant_type !== "refresh_token") throw new OAuthError("unsupported_grant_type", "grant_type must be refresh_token.");
  const refresh = requireString(form, "refresh_token");
  const clientId = requireString(form, "client_id");
  const record = await store.getToken(hashSecret(refresh));
  if (!record || record.kind !== "refresh") throw invalidGrant("Refresh token is invalid.");
  if (record.clientId !== clientId) throw invalidGrant("Refresh token was issued to a different client.");
  if (record.revoked) throw invalidGrant("Refresh token has been revoked.");
  if (record.expiresAt <= clock.now()) throw invalidGrant("Refresh token has expired.");
  if (record.used || !(await store.markUsed(hashSecret(refresh)))) {
    // A rotated refresh token was presented again. Treat the whole session as compromised.
    await store.revokeFamily(record.familyId);
    throw invalidGrant("Refresh token reuse detected. The session has been revoked.");
  }
  if (!(await isUserAllowed(record.uid))) {
    await store.revokeFamily(record.familyId);
    throw invalidGrant("This account can no longer use the MCP server.");
  }
  return issueTokenPair(store, { clientId, uid: record.uid, scope: record.scope, resource: record.resource, familyId: record.familyId }, clock);
}

export async function revokeToken(store: OAuthStore, token: string): Promise<void> {
  // RFC 7009: always succeed, so the endpoint does not reveal whether a token existed.
  const record = await store.getToken(hashSecret(token));
  if (record) await store.revokeFamily(record.familyId);
}

// ---------- resource server ----------

export interface VerifiedToken {
  uid: string;
  clientId: string;
  scope: string;
  familyId: string;
}

export class TokenError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/** Checks an access token: right kind, not revoked or expired, and issued for this resource. */
export async function verifyAccessToken(
  store: OAuthStore,
  token: string,
  resource: string,
  clock: Clock = systemClock
): Promise<VerifiedToken> {
  const record = await store.getToken(hashSecret(token));
  if (!record || record.kind !== "access") throw new TokenError("The access token is invalid.");
  if (record.revoked) throw new TokenError("The access token has been revoked.");
  if (record.expiresAt <= clock.now()) throw new TokenError("The access token has expired.");
  if (record.resource !== resource) throw new TokenError("The access token was issued for a different resource.");
  return { uid: record.uid, clientId: record.clientId, scope: record.scope, familyId: record.familyId };
}
