import { createHash, randomBytes } from "node:crypto";
import type { TokenSet } from "@/lib/domain/types";

/**
 * OAuth 2.0 Authorization Code Flow + PKCE (S256) no Microsoft identity platform v2.0.
 * O app é um cliente confidencial (client_secret no servidor) E usa PKCE — defesa em profundidade.
 */
export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  tenant: string; // "organizations" (qualquer conta corporativa) ou um tenant ID específico
  redirectUri: string;
  authority?: string; // padrão https://login.microsoftonline.com
}

export interface IdClaims { tid: string; oid: string; preferred_username?: string; name?: string }

export function createPkcePair() {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

const base = (c: OAuthConfig) => `${c.authority ?? "https://login.microsoftonline.com"}/${encodeURIComponent(c.tenant)}/oauth2/v2.0`;

export function buildAuthorizeUrl(c: OAuthConfig, p: { state: string; codeChallenge: string; scopes: string[]; loginHint?: string; prompt?: "select_account" | "consent" }) {
  const u = new URL(`${base(c)}/authorize`);
  u.searchParams.set("client_id", c.clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", c.redirectUri);
  u.searchParams.set("response_mode", "query");
  u.searchParams.set("scope", p.scopes.join(" "));
  u.searchParams.set("state", p.state);
  u.searchParams.set("code_challenge", p.codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  if (p.loginHint) u.searchParams.set("login_hint", p.loginHint);
  if (p.prompt) u.searchParams.set("prompt", p.prompt);
  return u.toString();
}

/** URL de consentimento administrativo (o admin do tenant concede em nome da organização). */
export function buildAdminConsentUrl(c: OAuthConfig, tenantId: string, state: string, scopes: string[]) {
  const u = new URL(`${c.authority ?? "https://login.microsoftonline.com"}/${encodeURIComponent(tenantId)}/v2.0/adminconsent`);
  u.searchParams.set("client_id", c.clientId);
  u.searchParams.set("scope", scopes.map((s) => (s.includes("://") ? s : `https://graph.microsoft.com/${s}`)).join(" "));
  u.searchParams.set("redirect_uri", c.redirectUri);
  u.searchParams.set("state", state);
  return u.toString();
}

export class OAuthError extends Error {
  constructor(public readonly code: string, message: string, public readonly needsReauth: boolean) { super(message); }
}

type FetchFn = typeof fetch;

async function tokenRequest(c: OAuthConfig, body: Record<string, string>, fetchFn: FetchFn): Promise<{ tokens: TokenSet; claims: IdClaims | null }> {
  const res = await fetchFn(`${base(c)}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...body }).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = String(json.error ?? res.status);
    // invalid_grant = refresh expirado/revogado ou consentimento retirado → reautenticar
    throw new OAuthError(code, String(json.error_description ?? "token request failed").split("\r\n")[0]!, code === "invalid_grant" || code === "interaction_required");
  }
  const tokens: TokenSet = {
    accessToken: String(json.access_token),
    refreshToken: json.refresh_token ? String(json.refresh_token) : null,
    expiresAt: Date.now() + Number(json.expires_in ?? 3600) * 1000,
    scopes: String(json.scope ?? "").split(" ").filter(Boolean),
  };
  return { tokens, claims: json.id_token ? decodeIdToken(String(json.id_token), c.clientId) : null };
}

export function exchangeCode(c: OAuthConfig, code: string, verifier: string, scopes: string[], fetchFn: FetchFn = fetch) {
  return tokenRequest(c, { grant_type: "authorization_code", code, redirect_uri: c.redirectUri, code_verifier: verifier, scope: scopes.join(" ") }, fetchFn);
}

export function refreshTokens(c: OAuthConfig, refreshToken: string, scopes: string[], fetchFn: FetchFn = fetch) {
  return tokenRequest(c, { grant_type: "refresh_token", refresh_token: refreshToken, scope: scopes.join(" ") }, fetchFn);
}

/**
 * Decodifica claims do id_token recebido diretamente do token endpoint via TLS
 * (OIDC Core 3.1.3.7 permite dispensar validação de assinatura neste caso).
 * Ainda assim validamos audience e presença de tid/oid.
 */
export function decodeIdToken(idToken: string, expectedAud?: string): IdClaims {
  const part = idToken.split(".")[1];
  if (!part) throw new OAuthError("invalid_id_token", "id_token malformado", true);
  const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
  if (expectedAud && claims.aud !== expectedAud) throw new OAuthError("invalid_audience", "id_token com audience inesperada", true);
  if (typeof claims.tid !== "string" || typeof claims.oid !== "string") throw new OAuthError("invalid_id_token", "id_token sem tid/oid", true);
  return { tid: claims.tid, oid: claims.oid, preferred_username: claims.preferred_username as string | undefined, name: claims.name as string | undefined };
}
