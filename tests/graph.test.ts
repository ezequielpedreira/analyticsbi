import { describe, expect, it } from "vitest";
import { GraphClient, GraphError } from "@/lib/microsoft/graph-client";
import { availabilityFromError, TeamsGraph } from "@/lib/microsoft/teams-graph";
import { FakeMicrosoft, ev, VTT_1 } from "./fixtures";

const client = (ms: FakeMicrosoft, sleeps: number[] = []) =>
  new GraphClient({ getAccessToken: async () => "at", fetchFn: ms.fetch as typeof fetch, sleep: async (n) => { sleeps.push(n); }, baseDelayMs: 1 });

describe("Microsoft Graph client", () => {
  it("pagina via @odata.nextLink", async () => {
    const ms = new FakeMicrosoft();
    ms.events = [ev("e1"), ev("e2"), ev("e3"), ev("e4"), ev("e5")];
    const g = new TeamsGraph(client(ms));
    const seen: string[] = []; let cursor: string | undefined;
    do { const p = await g.calendarView({ start: "2026-11-01T00:00:00Z", end: "2026-12-31T00:00:00Z", pageSize: 2, cursor }); seen.push(...p.events.map((e) => e.id)); cursor = p.nextCursor ?? undefined; } while (cursor);
    expect(seen).toEqual(["e1", "e2", "e3", "e4", "e5"]);
  });

  it("recusa cursor que não pertence ao calendarView do Graph", async () => {
    const g = new TeamsGraph(client(new FakeMicrosoft()));
    await expect(g.calendarView({ start: "a", end: "b", pageSize: 2, cursor: "https://evil.example/steal" })).rejects.toThrow(/invalid_cursor/);
  });

  it("rate limiting: respeita 429 + Retry-After e tenta de novo", async () => {
    const ms = new FakeMicrosoft();
    ms.rateLimitOnce.add("/v1.0/me");
    const sleeps: number[] = [];
    const me = await new TeamsGraph(client(ms, sleeps)).me();
    expect(me.userPrincipalName).toBe("ana@contoso.example");
    expect(sleeps).toEqual([0]);
  });

  it("não repete erros não transitórios e preserva innerError", async () => {
    const ms = new FakeMicrosoft();
    ms.events = [ev("e1", { transcriptError: { status: 403, code: "Forbidden", inner: "GraphAccessToTranscriptsDisabled" } })];
    const g = new TeamsGraph(client(ms));
    const err = await g.listTranscripts("om-e1").catch((e) => e);
    expect(err).toBeInstanceOf(GraphError);
    expect(err.innerCode).toBe("GraphAccessToTranscriptsDisabled");
    expect(availabilityFromError(err)).toBe("disabled_by_admin");
    expect(ms.calls.filter((c) => c.includes("/transcripts")).length).toBe(1);
  });

  it("recua para formato sem falantes quando o tenant desativa atribuição", async () => {
    const ms = new FakeMicrosoft();
    ms.speakerAttributionDisabled = true;
    ms.events = [ev("e1", { transcripts: [{ id: "t1", content: VTT_1, createdDateTime: "2026-12-01T14:00:00Z" }] })];
    const r = await new TeamsGraph(client(ms)).getTranscriptContent("om-e1", "t1");
    expect(r.speakerAttributed).toBe(false);
    expect(r.format).toBe("application/vnd.microsoft.graph.transcript+text");
    expect(r.content).not.toContain("<v ");
  });

  it("bloqueia URLs fora do Graph", async () => {
    await expect(client(new FakeMicrosoft()).request("https://evil.example/x")).rejects.toThrow(/not_allowed/);
  });
});
