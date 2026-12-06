import { describe, expect, it } from "vitest";
import { USER_A, USER_B, VTT_1, connect, ev, setup } from "./fixtures";
import { ConsentRequiredError } from "@/lib/meetings/meeting-service";
import { MissingScopeError } from "@/lib/meetings/connector-service";

const WINDOW = { start: "2026-11-01T00:00:00Z", end: "2026-12-31T00:00:00Z" };
const T = (id: string, content = VTT_1) => [{ id, content, createdDateTime: "2026-12-01T14:05:00Z" }];

async function synced(events: ReturnType<typeof ev>[], withTranscripts = true) {
  const env = setup();
  env.ms.events = events;
  await connect(env, USER_A, withTranscripts);
  await env.meetings.syncCalendar(USER_A, WINDOW);
  const { items } = await env.store.listMeetings(USER_A);
  const byExt = (id: string) => items.find((m) => m.externalEventId === id)!;
  return { env, items, byExt };
}

describe("Sincronização e importação de reuniões", () => {
  it("sincroniza com paginação e só registra reuniões Teams", async () => {
    const { items, env } = await synced([ev("e1"), ev("e2"), ev("e3", { joinUrl: null }), ev("e4"), ev("e5")]);
    expect(items).toHaveLength(4);
    const run = env.store.runs.find((r) => r.kind === "incremental")!;
    expect(run.status).toBe("succeeded");
    expect(run.itemsSeen).toBe(5);
  });

  it("diferencia reuniões organizadas pelo usuário de reuniões em que foi participante", async () => {
    const { byExt } = await synced([ev("org", { isOrganizer: true }), ev("att", { isOrganizer: false, organizer: "Outra Pessoa" })]);
    expect(byExt("org").userRole).toBe("organizer");
    expect(byExt("att").userRole).toBe("attendee");
  });

  it("participante NÃO presume acesso: transcrição inacessível vira permission_required", async () => {
    const { env, byExt } = await synced([ev("att", { isOrganizer: false, transcriptError: { status: 403, code: "Forbidden" } })]);
    const m = await env.meetings.checkTranscriptAvailability(USER_A, byExt("att").id);
    expect(m.transcriptAvailability).toBe("permission_required");
    await expect(env.meetings.importTeamsTranscript(USER_A, m.id, { consent: true })).rejects.toThrow();
    expect((await env.store.getMeeting(USER_A, m.id))!.importStatus).toBe("failed");
  });

  it("participante com acesso pode importar (usuário do convite)", async () => {
    const { env, byExt } = await synced([ev("att", { isOrganizer: false, transcripts: T("t1") })]);
    const r = await env.meetings.importTeamsTranscript(USER_A, byExt("att").id, { consent: true });
    expect(r.imported).toBe(1);
  });

  it("reunião sem transcrição é marcada e ignorada", async () => {
    const { env, byExt } = await synced([ev("e1", { transcripts: [] })]);
    expect((await env.meetings.checkTranscriptAvailability(USER_A, byExt("e1").id)).transcriptAvailability).toBe("none");
    const r = await env.meetings.importTeamsTranscript(USER_A, byExt("e1").id, { consent: true });
    expect(r.imported).toBe(0);
    expect((await env.store.getMeeting(USER_A, byExt("e1").id))!.importStatus).toBe("skipped");
  });

  it("reunião de outro tenant (onlineMeeting não resolvível pelo usuário) não quebra a sincronização", async () => {
    const { env, byExt } = await synced([ev("ext", { isOrganizer: false, onlineMeetingId: null, organizer: "Fornecedor Externo" })]);
    expect((await env.meetings.checkTranscriptAvailability(USER_A, byExt("ext").id)).transcriptAvailability).toBe("not_online");
  });

  it("bloqueio administrativo é exibido como disabled_by_admin", async () => {
    const { env, byExt } = await synced([ev("e1", { transcriptError: { status: 403, code: "Forbidden", inner: "GraphAccessToTranscriptsDisabled" } })]);
    expect((await env.meetings.checkTranscriptAvailability(USER_A, byExt("e1").id)).transcriptAvailability).toBe("disabled_by_admin");
  });

  it("sem o escopo de transcrições, importação é negada e status indica permissão", async () => {
    const { env, byExt } = await synced([ev("e1", { transcripts: T("t1") })], false);
    await expect(env.meetings.importTeamsTranscript(USER_A, byExt("e1").id, { consent: true })).rejects.toThrow(MissingScopeError);
    expect((await env.meetings.checkTranscriptAvailability(USER_A, byExt("e1").id)).transcriptAvailability).toBe("permission_required");
  });

  it("exige consentimento explícito para importar e para processar", async () => {
    const { env, byExt } = await synced([ev("e1", { transcripts: T("t1") })]);
    await expect(env.meetings.importTeamsTranscript(USER_A, byExt("e1").id, { consent: false })).rejects.toThrow(ConsentRequiredError);
    await env.meetings.importTeamsTranscript(USER_A, byExt("e1").id, { consent: true });
    await expect(env.meetings.processMeeting(USER_A, byExt("e1").id)).rejects.toThrow(ConsentRequiredError);
  });

  it("deduplica transcrições (reimportação idempotente)", async () => {
    const { env, byExt } = await synced([ev("e1", { transcripts: T("t1") })]);
    const id = byExt("e1").id;
    expect((await env.meetings.importTeamsTranscript(USER_A, id, { consent: true })).imported).toBe(1);
    expect(await env.meetings.importTeamsTranscript(USER_A, id, { consent: true })).toEqual({ imported: 0, duplicates: 1 });
    expect(await env.store.listTranscripts(USER_A, id)).toHaveLength(1);
  });

  it("re-sincronizar não duplica reuniões nem reseta status de importação", async () => {
    const { env, byExt } = await synced([ev("e1", { transcripts: T("t1") })]);
    await env.meetings.importTeamsTranscript(USER_A, byExt("e1").id, { consent: true });
    await env.meetings.syncCalendar(USER_A, WINDOW);
    const { items } = await env.store.listMeetings(USER_A);
    expect(items).toHaveLength(1);
    expect(items[0]!.importStatus).toBe("imported");
  });

  it("isolamento entre usuários: B não vê nem importa reuniões de A", async () => {
    const { env, byExt } = await synced([ev("e1", { transcripts: T("t1") })]);
    const id = byExt("e1").id;
    await env.meetings.importTeamsTranscript(USER_A, id, { consent: true });
    expect(await env.store.getMeeting(USER_B, id)).toBeNull();
    expect(await env.store.getSegments(USER_B, id)).toEqual([]);
    expect((await env.store.listMeetings(USER_B)).items).toEqual([]);
    expect(await env.store.searchSegments(USER_B, "dashboard", 10)).toEqual([]);
    await expect(env.meetings.importTeamsTranscript(USER_B, id, { consent: true })).rejects.toThrow(/não encontrada/);
  });

  it("upload manual (Phase 1A) continua funcionando sem conexão Microsoft", async () => {
    const env = setup({ configured: false });
    const m = await env.meetings.uploadManualTranscript(USER_A, { title: "Kickoff", startsAt: null, content: VTT_1, filename: "kickoff.vtt" });
    expect(m.source).toBe("manual_upload");
    expect((await env.store.getSegments(USER_A, m.id)).length).toBeGreaterThan(3);
  });

  it("excluir transcrição remove conteúdo e artefatos", async () => {
    const env = setup({ configured: false });
    const m = await env.meetings.uploadManualTranscript(USER_A, { title: "Kickoff", startsAt: null, content: VTT_1, filename: "k.vtt" });
    await env.meetings.authorizeProcessing(USER_A, m.id);
    await env.meetings.processMeeting(USER_A, m.id);
    await env.meetings.deleteTranscripts(USER_A, m.id);
    expect(await env.store.getSegments(USER_A, m.id)).toEqual([]);
    expect(await env.store.listArtifacts(USER_A, { meetingId: m.id })).toEqual([]);
  });
});
