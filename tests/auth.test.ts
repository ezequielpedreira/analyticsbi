import { describe, expect, it } from "vitest";
import { CLIENT_ID, USER_A, USER_B, connect, idToken, setup } from "./fixtures";
import { createPkcePair, decodeIdToken, OAuthError } from "@/lib/microsoft/oauth";
import { createHash } from "node:crypto";
import { NotConnectedError } from "@/lib/meetings/connector-service";

describe("Autenticação OAuth + PKCE", () => {
  it("gera PKCE S256 válido e URL de autorização com escopos mínimos", async () => {
    const { verifier, challenge } = createPkcePair();
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(challenge);
    const env = setup();
    const url = new URL(await env.connector.startConnect(USER_A, { includeTranscripts: false }));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.pathname).toContain("/organizations/oauth2/v2.0/authorize");
    const scopes = url.searchParams.get("scope")!.split(" ");
    expect(scopes).toEqual(expect.arrayContaining(["User.Read", "Calendars.Read", "OnlineMeetings.Read", "offline_access"]));
    expect(scopes).not.toContain("OnlineMeetingTranscript.Read.All"); // consentimento incremental
  });

  it("conecta, identifica usuário/tenant e guarda tokens apenas criptografados", async () => {
    const env = setup();
    const conn = await connect(env);
    expect(conn.status).toBe("connected");
    expect(conn.msTenantId).toBe("aaaaaaaa-0000-0000-0000-000000000001");
    expect(conn.msUserPrincipalName).toBe("ana@contoso.example");
    const stored = env.store.tokens.get(conn.id)!;
    expect(stored.cipher).not.toContain("rt-synthetic");
    expect(env.vault.openTokens(stored.cipher).refreshToken).toBe("rt-synthetic");
  });

  it("rejeita state reutilizado, expirado ou de outro usuário", async () => {
    const env = setup();
    const url = new URL(await env.connector.startConnect(USER_A, { includeTranscripts: false }));
    const state = url.searchParams.get("state");
    await expect(env.connector.completeConnect(USER_B, { code: "x", state })).rejects.toThrow(OAuthError);
    await expect(env.connector.completeConnect(USER_A, { code: "x", state })).rejects.toThrow(/state/); // consumido
    let t = Date.now();
    const env2 = setup({ now: () => t });
    const s2 = new URL(await env2.connector.startConnect(USER_A, { includeTranscripts: false })).searchParams.get("state");
    t += 11 * 60 * 1000;
    await expect(env2.connector.completeConnect(USER_A, { code: "x", state: s2 })).rejects.toThrow(/expirado/);
  });

  it("trata falha de consentimento (access_denied) sem criar conexão", async () => {
    const env = setup();
    const state = new URL(await env.connector.startConnect(USER_A, { includeTranscripts: true })).searchParams.get("state");
    await expect(env.connector.completeConnect(USER_A, { state, error: "access_denied", errorDescription: "AADSTS65004: User declined to consent" })).rejects.toThrow(/declined/);
    expect(await env.store.getConnection(USER_A)).toBeNull();
    expect(env.store.audits.some((a) => a.action === "microsoft.connect.callback" && a.outcome === "denied")).toBe(true);
  });

  it("valida audience e claims do id_token", () => {
    expect(() => decodeIdToken(idToken({ aud: "outro-app" }), CLIENT_ID)).toThrow(/audience/);
    expect(() => decodeIdToken(idToken({ tid: undefined }), CLIENT_ID)).toThrow(/tid/);
  });

  it("renova token expirado com refresh token", async () => {
    let t = Date.now();
    const env = setup({ now: () => t });
    await connect(env);
    t += 2 * 3600 * 1000;
    const before = env.ms.calls.filter((c) => c.includes("/token")).length;
    const at = await env.connector.getAccessToken(USER_A);
    expect(at).toMatch(/^at-refresh_token/);
    expect(env.ms.calls.filter((c) => c.includes("/token")).length).toBe(before + 1);
  });

  it("revogação de permissões (invalid_grant) marca needs_reauth e bloqueia uso", async () => {
    let t = Date.now();
    const env = setup({ now: () => t });
    await connect(env);
    t += 2 * 3600 * 1000;
    env.ms.tokenError = { error: "invalid_grant", error_description: "AADSTS50173: grant revoked" };
    await expect(env.connector.getAccessToken(USER_A)).rejects.toThrow(NotConnectedError);
    expect((await env.store.getConnection(USER_A))!.status).toBe("needs_reauth");
    await expect(env.connector.getAccessToken(USER_A)).rejects.toThrow(/reconecte/);
  });

  it("impede trocar silenciosamente a conta Microsoft vinculada", async () => {
    const env = setup();
    await connect(env);
    env.ms.idClaims = { oid: "outra-pessoa" };
    await expect(connect(env)).rejects.toThrow(/Outra conta/);
  });

  it("desconectar apaga tokens e o status reflete isso", async () => {
    const env = setup();
    const conn = await connect(env);
    await env.connector.disconnect(USER_A, { deleteImportedContent: false });
    expect(env.store.tokens.has(conn.id)).toBe(false);
    expect((await env.connector.status(USER_A)).status).toBe("disconnected");
    await expect(env.connector.getAccessToken(USER_A)).rejects.toThrow(NotConnectedError);
  });

  it("sem credenciais Microsoft não simula conexão", async () => {
    const env = setup({ configured: false });
    expect((await env.connector.status(USER_A)).configured).toBe(false);
    await expect(env.connector.startConnect(USER_A, { includeTranscripts: false })).rejects.toThrow(/não configurada/);
  });
});
