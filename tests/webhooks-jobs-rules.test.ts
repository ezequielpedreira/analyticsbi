import { describe, expect, it } from "vitest";
import { handleGraphWebhook } from "@/lib/meetings/webhooks";
import { nextRetry, runJobs } from "@/lib/meetings/jobs";
import { applyRules, ruleMatches } from "@/lib/meetings/rules";
import { sha256 } from "@/lib/security/crypto";
import type { ImportRule, Meeting } from "@/lib/domain/types";
import { USER_A, VTT_1, connect, ev, setup } from "./fixtures";

async function withSub() {
  const env = setup();
  const conn = await connect(env);
  await env.store.saveSubscription({ connectionId: conn.id, workspaceId: USER_A.workspaceId, userId: USER_A.userId, externalSubscriptionId: "sub-1",
    resource: "communications/onlineMeetings/om-1/transcripts", clientStateHash: sha256("segredo-client-state"), expiresAt: new Date(Date.now() + 3600_000).toISOString(), status: "active" });
  return env;
}
const notif = (o: Record<string, unknown> = {}) => ({ value: [{ subscriptionId: "sub-1", clientState: "segredo-client-state", changeType: "created", resource: "communications/onlineMeetings/om-1/transcripts/t1", ...o }] });

describe("Webhooks", () => {
  it("responde ao handshake de validação com o token em text/plain", async () => {
    const r = await handleGraphWebhook(setup().store, { validationToken: "abc 123", body: null });
    expect(r).toMatchObject({ status: 200, body: "abc 123", contentType: "text/plain" });
  });

  it("rejeita clientState inválido ou subscription desconhecida", async () => {
    const env = await withSub();
    expect((await handleGraphWebhook(env.store, { validationToken: null, body: notif({ clientState: "errado" }) })).rejected).toBe(1);
    expect((await handleGraphWebhook(env.store, { validationToken: null, body: notif({ subscriptionId: "sub-x" }) })).rejected).toBe(1);
    expect(env.store.jobs).toHaveLength(0);
  });

  it("deduplica webhooks repetidos e enfileira um único job", async () => {
    const env = await withSub();
    const a = await handleGraphWebhook(env.store, { validationToken: null, body: notif() });
    const b = await handleGraphWebhook(env.store, { validationToken: null, body: notif() });
    expect(a).toMatchObject({ status: 202, accepted: 1 });
    expect(b.duplicates).toBe(1);
    expect(env.store.jobs).toHaveLength(1);
  });

  it("lifecycle: subscriptionRemoved marca a subscription e agenda reconciliação; reauthorizationRequired agenda renovação", async () => {
    const env = await withSub();
    await handleGraphWebhook(env.store, { validationToken: null, body: notif({ lifecycleEvent: "subscriptionRemoved" }) });
    expect((await env.store.findSubscription("sub-1"))!.status).toBe("removed");
    await handleGraphWebhook(env.store, { validationToken: null, body: notif({ lifecycleEvent: "reauthorizationRequired" }) });
    expect(env.store.jobs.map((j) => j.kind)).toEqual(["reconcile", "renew_subscription"]);
  });

  it("expiração de subscriptions é detectável para renovação", async () => {
    const env = await withSub();
    expect(await env.store.listSubscriptionsExpiringBefore(new Date(Date.now() + 2 * 3600_000).toISOString())).toHaveLength(1);
    expect(await env.store.listSubscriptionsExpiringBefore(new Date().toISOString())).toHaveLength(0);
  });

  it("payload inválido retorna 400", async () => {
    expect((await handleGraphWebhook(setup().store, { validationToken: null, body: { foo: 1 } })).status).toBe(400);
  });
});

describe("Fila de jobs", () => {
  it("é idempotente pela chave e faz retry com backoff até virar dead", async () => {
    const env = setup({ configured: false });
    const base = { workspaceId: USER_A.workspaceId, userId: USER_A.userId, meetingId: null, kind: "renew_subscription" as const, maxAttempts: 2, runAfter: new Date(0).toISOString(), payload: {} };
    expect((await env.store.enqueueJob({ ...base, idempotencyKey: "k1" })).created).toBe(true);
    expect((await env.store.enqueueJob({ ...base, idempotencyKey: "k1" })).created).toBe(false);
    let now = new Date();
    let r = await runJobs(env.store, env.meetings, { now: () => now });
    expect(r[0]!.ok).toBe(false);
    expect(env.store.jobs[0]!.status).toBe("queued");
    expect(new Date(env.store.jobs[0]!.runAfter).getTime()).toBeGreaterThan(now.getTime());
    now = new Date(now.getTime() + 10 * 60_000);
    r = await runJobs(env.store, env.meetings, { now: () => now });
    expect(env.store.jobs[0]!.status).toBe("dead");
    expect(new Date(nextRetry(3, 0)).getTime()).toBe(120_000);
  });

  it("job de processamento respeita consentimento", async () => {
    const env = setup({ configured: false });
    const m = await env.meetings.uploadManualTranscript(USER_A, { title: "x", startsAt: null, content: VTT_1, filename: "x.vtt" });
    await env.store.enqueueJob({ workspaceId: USER_A.workspaceId, userId: USER_A.userId, meetingId: m.id, kind: "process_transcript", idempotencyKey: "p1", maxAttempts: 1, runAfter: new Date(0).toISOString(), payload: {} });
    const r = await runJobs(env.store, env.meetings);
    expect(r[0]!.error).toMatch(/não autorizado/);
  });
});

describe("Regras de importação", () => {
  const rule = (o: Partial<ImportRule>): ImportRule => ({ id: "r", workspaceId: "w", userId: "u", name: "r", enabled: true, mode: "suggest", keyword: null, projectId: null, organizerEmails: [], recurringOnly: false, windowStart: null, windowEnd: null, ...o });
  const meeting = { title: "Status Orçado Realizado", organizerEmail: "ana@contoso.example", isRecurring: true, startsAt: "2026-12-01T13:00:00.000Z", suggestedProjectId: null } as Meeting;

  it("regra desabilitada ou sem critério nunca casa (sem importação indiscriminada)", () => {
    expect(ruleMatches(rule({ keyword: "orçado", enabled: false }), meeting)).toBe(false);
    expect(ruleMatches(rule({}), meeting)).toBe(false);
    expect(ruleMatches(rule({ keyword: "orcado" }), meeting)).toBe(true);
    expect(ruleMatches(rule({ keyword: "orcado", organizerEmails: ["outro@x.com"] }), meeting)).toBe(false);
    expect(ruleMatches(rule({ recurringOnly: true, windowEnd: "2026-11-01T00:00:00Z" }), meeting)).toBe(false);
  });

  it("modo manual (padrão) não aplica regras; automático importa revalidando permissões", async () => {
    const env = setup();
    env.ms.events = [ev("e1", { subject: "Status Orçado", transcripts: [{ id: "t1", content: VTT_1, createdDateTime: "2026-12-01T14:00:00Z" }] }), ev("e2", { subject: "Status Orçado", transcriptError: { status: 403, code: "Forbidden" } }), ev("e3", { subject: "Outro assunto" })];
    const conn = await connect(env);
    await env.meetings.syncCalendar(USER_A, { start: "2026-11-01T00:00:00Z", end: "2026-12-31T00:00:00Z" });
    await env.store.saveRule(USER_A, { name: "orc", enabled: true, mode: "auto_import", keyword: "orçado", projectId: null, organizerEmails: [], recurringOnly: false, windowStart: null, windowEnd: null });
    expect(conn.syncMode).toBe("manual");
    expect((await applyRules(USER_A, env.store, env.meetings)).imported).toHaveLength(0);
    await env.store.saveConnection({ ...(await env.store.getConnection(USER_A))!, syncMode: "automatic" });
    const r = await applyRules(USER_A, env.store, env.meetings);
    expect(r.imported).toHaveLength(1);
    expect(r.skipped).toHaveLength(1); // sem permissão para e2
    const { items } = await env.store.listMeetings(USER_A);
    expect(items.find((m) => m.title === "Outro assunto")!.importStatus).toBe("not_imported");
  });
});
