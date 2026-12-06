import { describe, expect, it } from "vitest";
import { classifyMeeting } from "@/lib/discovery/classify";
import { compareArtifacts } from "@/lib/discovery/compare";
import type { Artifact, Project } from "@/lib/domain/types";
import { USER_A, VTT_1, VTT_2, setup } from "./fixtures";

const projects: Project[] = [
  { id: "p-orc", workspaceId: USER_A.workspaceId, name: "Orçado Realizado", description: "Painel financeiro de orçado x realizado", keywords: ["orçado", "realizado", "centro de custo"], technologies: ["Power BI", "Lakehouse"] },
  { id: "p-rh", workspaceId: USER_A.workspaceId, name: "People Analytics", description: "Indicadores de RH", keywords: ["turnover", "headcount"], technologies: ["Power BI"] },
];
const meeting = (title: string) => ({ title, organizerEmail: null, organizerName: null, participants: [] });

describe("Classificação de projetos", () => {
  it("sugere projeto com justificativa, confiança e alternativas", () => {
    const c = classifyMeeting({ meeting: meeting("Alinhamento Orçado Realizado - centro de custo"), projects, history: [] });
    expect(c.suggestedProjectId).toBe("p-orc");
    expect(c.confidence).toBeGreaterThan(0.55);
    expect(c.rationale.join(" ")).toMatch(/nome do projeto/);
  });

  it("evita associação automática em casos ambíguos", () => {
    const c = classifyMeeting({ meeting: meeting("Daily do time"), projects, history: [] });
    expect(c.suggestedProjectId).toBeNull();
    expect(c.ambiguous).toBe(true);
    const tie = classifyMeeting({ meeting: meeting("Power BI"), projects: projects.map((p) => ({ ...p, name: "Power BI " + p.id })), history: [] });
    expect(tie.suggestedProjectId).toBeNull();
  });

  it("aprende com correções do usuário", () => {
    const history = [{ meetingTitle: "Sync semanal financeiro", projectId: "p-rh", status: "confirmed" as const }, { meetingTitle: "Sync semanal financeiro", projectId: "p-orc", status: "rejected" as const }];
    const c = classifyMeeting({ meeting: meeting("Sync semanal financeiro"), projects, history });
    expect(c.suggestedProjectId).toBe("p-rh");
  });
});

describe("Comparação entre reuniões e rastreabilidade", () => {
  async function twoMeetings() {
    const env = setup({ configured: false });
    await env.store.saveProject(USER_A, { id: "p-orc", name: projects[0]!.name, description: null, keywords: projects[0]!.keywords, technologies: [] });
    const m1 = await env.meetings.uploadManualTranscript(USER_A, { title: "Reunião 1", startsAt: "2026-11-20T13:00:00Z", content: VTT_1, filename: "r1.vtt", projectId: "p-orc" });
    await env.meetings.authorizeProcessing(USER_A, m1.id);
    await env.meetings.processMeeting(USER_A, m1.id);
    return { env, m1 };
  }

  it("cada artefato aponta para segmento e timestamp de origem", async () => {
    const { env, m1 } = await twoMeetings();
    const arts = await env.store.listArtifacts(USER_A, { meetingId: m1.id });
    const segs = await env.store.getSegments(USER_A, m1.id);
    const nonSummary = arts.filter((a) => a.kind !== "summary");
    expect(nonSummary.length).toBeGreaterThanOrEqual(4);
    for (const a of nonSummary) {
      expect(a.evidence.length).toBeGreaterThan(0);
      for (const e of a.evidence) {
        const seg = segs.find((s) => s.id === e.segmentId)!;
        expect(seg).toBeDefined();
        expect(seg.maskedText).toContain(e.quote);
        expect(e.startMs).toBe(seg.startMs);
      }
    }
    const action = nonSummary.find((a) => a.kind === "action_item")!;
    expect(action.owner).toBe("Bruno Lima"); // "Eu vou…" dito por Bruno
    expect(action.dueDate).toBe("sexta");
  });

  it("detecta mudanças entre reuniões do projeto sem sobrescrever aprovados", async () => {
    const { env, m1 } = await twoMeetings();
    const decision = (await env.store.listArtifacts(USER_A, { meetingId: m1.id, kind: "decision" }))[0]!;
    await env.meetings.reviewArtifact(USER_A, decision.id, { status: "approved" });
    const m2 = await env.meetings.uploadManualTranscript(USER_A, { title: "Reunião 2", startsAt: "2026-11-27T13:00:00Z", content: VTT_2, filename: "r2.vtt", projectId: "p-orc" });
    await env.meetings.authorizeProcessing(USER_A, m2.id);
    const r = await env.meetings.processMeeting(USER_A, m2.id);
    expect(r.changes).toBeGreaterThan(0);
    const changes = await env.store.listChangeEvents(USER_A, "p-orc");
    const types = changes.map((c) => c.changeType);
    expect(types).toContain("changed_requirement");
    expect(types).toContain("new_blocker");
    expect(changes.every((c) => c.approvalStatus === "pending" && c.sourceMeetingId === m2.id && c.evidenceQuote)).toBe(true);
    const req = changes.find((c) => c.changeType === "changed_requirement")!;
    expect(req.previousValue).toContain("margem por região");
    expect(req.proposedValue).toContain("produto");
    // a decisão aprovada continua intacta
    expect((await env.store.listArtifacts(USER_A, { meetingId: m1.id, kind: "decision" }))[0]!).toMatchObject({ reviewStatus: "approved", content: decision.content });
  });

  it("regras de comparação: responsável, prazo, resolução e conflito", () => {
    const base = (o: Partial<Artifact>): Artifact => ({ id: "x", meetingId: "m1", workspaceId: "w", projectId: "p", kind: "action_item", artifactKey: "action_item:dicionario", content: "Bruno vai enviar o dicionário até sexta.", owner: "Bruno", dueDate: "sexta", confidence: 0.7, reviewStatus: "pending", evidence: [{ segmentId: "s", quote: "q", startMs: 1000, speaker: null }], ...o });
    const out = compareArtifacts({ projectId: "p", newMeetingId: "m2", previous: [base({}), base({ kind: "decision", artifactKey: "decision:fonte", content: "Decidimos usar Lakehouse.", reviewStatus: "approved" })],
      current: [base({ meetingId: "m2", owner: "Carla", dueDate: "segunda", content: "Carla fica com o dicionário até segunda." }), base({ meetingId: "m2", kind: "decision", artifactKey: "decision:fonte", content: "Decidimos usar Warehouse." })] });
    const t = out.map((c) => c.changeType);
    expect(t).toEqual(expect.arrayContaining(["owner_change", "deadline_change", "conflicting_decision"]));
    const done = compareArtifacts({ projectId: "p", newMeetingId: "m2", previous: [base({})], current: [base({ meetingId: "m2", content: "Dicionário já enviei, concluído." })] });
    expect(done.map((c) => c.changeType)).toContain("resolved_action_item");
  });
});
