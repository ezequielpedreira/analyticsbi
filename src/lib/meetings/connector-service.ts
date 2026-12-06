import { randomUUID } from "node:crypto";
import type { AuthContext, Connection, TokenSet } from "@/lib/domain/types";
import type { Store } from "@/lib/store/store";
import { TokenVault, randomToken } from "@/lib/security/crypto";
import { buildAdminConsentUrl, buildAuthorizeUrl, createPkcePair, exchangeCode, OAuthError, refreshTokens, type OAuthConfig } from "@/lib/microsoft/oauth";
import { ADMIN_CONSENT_SCOPES, PERMISSIONS_MATRIX, SCOPES, hasScope } from "@/lib/microsoft/permissions";
import { GraphClient } from "@/lib/microsoft/graph-client";
import { TeamsGraph } from "@/lib/microsoft/teams-graph";

export class NotConnectedError extends Error { constructor(msg = "Conta Microsoft não conectada") { super(msg); } }
export class MissingScopeError extends Error { constructor(public readonly scope: string) { super(`Permissão ausente: ${scope}`); } }

export interface ConnectorDeps {
  store: Store;
  vault: TokenVault;
  oauth: OAuthConfig | null; // null = credenciais Microsoft ainda não configuradas
  fetchFn?: typeof fetch;
  now?: () => number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_MS = 5 * 60 * 1000;

/** Microsoft Teams Connector: OAuth, cofre de tokens, status, renovação e desconexão. */
export class ConnectorService {
  constructor(private readonly d: ConnectorDeps) {}
  private now() { return (this.d.now ?? Date.now)(); }

  isConfigured() { return this.d.oauth !== null; }

  private requireOAuth(): OAuthConfig {
    if (!this.d.oauth) throw new Error("Integração Microsoft não configurada: defina MICROSOFT_CLIENT_ID/SECRET/REDIRECT_URI");
    return this.d.oauth;
  }

  /** Inicia o fluxo. includeTranscripts = consentimento incremental do escopo que exige admin. */
  async startConnect(ctx: AuthContext, opts: { includeTranscripts: boolean; loginHint?: string }) {
    const oauth = this.requireOAuth();
    const scopes = [...SCOPES.base, ...(opts.includeTranscripts ? SCOPES.transcripts : [])];
    const { verifier, challenge } = createPkcePair();
    const state = randomToken();
    await this.d.store.saveOAuthState({ state, workspaceId: ctx.workspaceId, userId: ctx.userId, verifierCipher: this.d.vault.encrypt(verifier), scopes, expiresAt: this.now() + STATE_TTL_MS });
    await this.d.store.audit({ ...ctx, actor: "user", action: "microsoft.connect.start", outcome: "allowed", detail: { scopes } });
    return buildAuthorizeUrl(oauth, { state, codeChallenge: challenge, scopes, loginHint: opts.loginHint, prompt: "select_account" });
  }

  adminConsentUrl(tenantId: string) {
    return buildAdminConsentUrl(this.requireOAuth(), tenantId, randomToken(), [...SCOPES.transcripts]);
  }

  /** Callback: valida state (uso único, TTL, mesmo usuário), troca código e grava tokens criptografados. */
  async completeConnect(ctx: AuthContext, p: { code?: string | null; state?: string | null; error?: string | null; errorDescription?: string | null }) {
    if (!p.state) throw new OAuthError("invalid_state", "state ausente", true);
    const saved = await this.d.store.consumeOAuthState(p.state);
    if (!saved || saved.expiresAt < this.now() || saved.userId !== ctx.userId || saved.workspaceId !== ctx.workspaceId) {
      await this.d.store.audit({ ...ctx, actor: "user", action: "microsoft.connect.callback", outcome: "denied", detail: { reason: "invalid_state" } });
      throw new OAuthError("invalid_state", "state inválido, expirado ou de outro usuário", true);
    }
    if (p.error || !p.code) {
      // consent_required / access_denied / admin_consent_required
      await this.d.store.audit({ ...ctx, actor: "user", action: "microsoft.connect.callback", outcome: "denied", detail: { error: p.error } });
      throw new OAuthError(p.error ?? "missing_code", p.errorDescription ?? "Consentimento não concedido", false);
    }
    const oauth = this.requireOAuth();
    const { tokens, claims } = await exchangeCode(oauth, p.code, this.d.vault.decrypt(saved.verifierCipher), saved.scopes, this.d.fetchFn);
    if (!claims) throw new OAuthError("invalid_id_token", "id_token ausente", true);
    const existing = await this.d.store.getConnection(ctx);
    if (existing?.msUserId && existing.msUserId !== claims.oid) {
      // impede trocar silenciosamente a identidade vinculada
      throw new OAuthError("account_mismatch", "Outra conta Microsoft já está vinculada. Desconecte antes de trocar.", false);
    }
    const conn: Connection = {
      id: existing?.id ?? randomUUID(), workspaceId: ctx.workspaceId, userId: ctx.userId, provider: "microsoft",
      msTenantId: claims.tid, msUserId: claims.oid, msUserPrincipalName: claims.preferred_username ?? null, msDisplayName: claims.name ?? null,
      status: "connected", grantedScopes: tokens.scopes, lastSyncAt: existing?.lastSyncAt ?? null, lastError: null, syncMode: existing?.syncMode ?? "manual",
    };
    await this.d.store.saveConnection(conn);
    await this.d.store.saveEncryptedTokens(conn.id, this.d.vault.sealTokens(tokens), tokens.expiresAt);
    await this.d.store.audit({ ...ctx, actor: "user", action: "microsoft.connect.completed", outcome: "allowed", detail: { tenant: claims.tid, scopes: tokens.scopes } });
    return conn;
  }

  /** Access token válido (renova com refresh token). Nunca deve ser exposto a modelos de IA. */
  async getAccessToken(ctx: AuthContext): Promise<string> {
    const conn = await this.d.store.getConnection(ctx);
    if (!conn || conn.status === "disconnected" || conn.status === "revoked") throw new NotConnectedError();
    if (conn.status === "needs_reauth") throw new NotConnectedError("Autenticação Microsoft expirada: reconecte a conta");
    const enc = await this.d.store.getEncryptedTokens(conn.id);
    if (!enc) throw new NotConnectedError();
    const tokens: TokenSet = this.d.vault.openTokens(enc.cipher);
    if (tokens.expiresAt - REFRESH_SKEW_MS > this.now()) return tokens.accessToken;
    if (!tokens.refreshToken) { await this.markReauth(ctx, conn, "refresh token ausente"); throw new NotConnectedError("Autenticação expirada"); }
    try {
      const { tokens: fresh } = await refreshTokens(this.requireOAuth(), tokens.refreshToken, conn.grantedScopes.filter((s) => s !== "openid" && s !== "profile"), this.d.fetchFn);
      const merged: TokenSet = { ...fresh, refreshToken: fresh.refreshToken ?? tokens.refreshToken };
      await this.d.store.saveEncryptedTokens(conn.id, this.d.vault.sealTokens(merged), merged.expiresAt);
      if (merged.scopes.length) await this.d.store.saveConnection({ ...conn, grantedScopes: merged.scopes });
      return merged.accessToken;
    } catch (e) {
      if (e instanceof OAuthError && e.needsReauth) { await this.markReauth(ctx, conn, e.message); throw new NotConnectedError("Consentimento revogado ou sessão expirada: reconecte"); }
      throw e;
    }
  }

  private async markReauth(ctx: AuthContext, conn: Connection, reason: string) {
    await this.d.store.saveConnection({ ...conn, status: "needs_reauth", lastError: reason });
    await this.d.store.audit({ ...ctx, actor: "system", action: "microsoft.token.reauth_required", outcome: "error", detail: { reason } });
  }

  graph(ctx: AuthContext) {
    return new TeamsGraph(new GraphClient({ getAccessToken: () => this.getAccessToken(ctx), fetchFn: this.d.fetchFn }));
  }

  async requireScope(ctx: AuthContext, scope: string) {
    const conn = await this.d.store.getConnection(ctx);
    if (!conn || conn.status !== "connected") throw new NotConnectedError();
    if (!hasScope(conn.grantedScopes, scope)) throw new MissingScopeError(scope);
    return conn;
  }

  /** Status para UI e ferramenta MCP get_connection_status (sem tokens). */
  async status(ctx: AuthContext) {
    const conn = await this.d.store.getConnection(ctx);
    const granted = conn?.grantedScopes ?? [];
    const required = [...SCOPES.base.filter((s) => !["openid", "profile"].includes(s)), ...SCOPES.transcripts];
    return {
      configured: this.isConfigured(),
      connected: conn?.status === "connected",
      status: conn?.status ?? "not_connected",
      account: conn ? { displayName: conn.msDisplayName, userPrincipalName: conn.msUserPrincipalName, tenantId: conn.msTenantId } : null,
      lastSyncAt: conn?.lastSyncAt ?? null,
      lastError: conn?.lastError ?? null,
      syncMode: conn?.syncMode ?? "manual",
      permissions: required.map((scope) => ({
        scope, granted: hasScope(granted, scope), adminConsentRequired: ADMIN_CONSENT_SCOPES.has(scope),
        usedFor: PERMISSIONS_MATRIX.filter((r) => r.permission.startsWith(scope)).map((r) => r.feature),
      })),
      canImportTranscripts: conn?.status === "connected" && hasScope(granted, "OnlineMeetingTranscript.Read.All"),
    };
  }

  /** Verifica a conexão consultando /me (detecta revogação/expiração reais). */
  async verify(ctx: AuthContext) {
    try { const me = await this.graph(ctx).me(); return { ok: true as const, upn: me.userPrincipalName }; }
    catch (e) { return { ok: false as const, error: (e as Error).message }; }
  }

  /**
   * Desconecta: apaga tokens imediatamente. A revogação do consentimento no lado Microsoft
   * é feita pelo usuário (myapps.microsoft.com) ou pelo admin (Entra ID) — não existe endpoint
   * de revogação de refresh token por aplicação para apps de terceiros.
   */
  async disconnect(ctx: AuthContext, opts: { deleteImportedContent: boolean }) {
    const conn = await this.d.store.getConnection(ctx);
    if (!conn) return;
    await this.d.store.deleteTokens(conn.id);
    await this.d.store.saveConnection({ ...conn, status: "disconnected", grantedScopes: [], lastError: null });
    if (opts.deleteImportedContent) {
      const { items } = await this.d.store.listMeetings(ctx, { limit: 10_000 });
      for (const m of items.filter((x) => x.source === "microsoft_teams")) await this.d.store.deleteMeetingContent(ctx, m.id);
    }
    await this.d.store.audit({ ...ctx, actor: "user", action: "microsoft.disconnect", outcome: "allowed", detail: opts });
  }
}
