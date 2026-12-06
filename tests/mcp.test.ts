import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createTeamsMcpServer, TOOL_NAMES } from "@/lib/mcp/server";
import { RateLimiter } from "@/lib/security/rate-limit";
import type { AuthContext } from "@/lib/domain/types";
import { USER_A, USER_B, VTT_1, connect, ev, setup } from "./fixtures";

async function client(env: ReturnType<typeof setup>, ctx: AuthContext, limiter?: RateLimiter) {
  const server = createTeamsMcpServer({ store: env.store, connector: env.connector, meetings: env.meetings, limiter: limiter ?? new RateLimiter(1000, 1000) }, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[])[0]!.text;
    let data: any; try { data = JSON.parse(text); } catch { data = { error: "validation", message: text }; } // eslint-disable-line
    return { isError: r.isError === true, data, raw: text };
  };
  return { c, call };
}

async function prepared() {
  const env = setup();
  env.ms.events = [ev("e1", { subject: "Kickoff Orçado", transcripts: [{ id: "t1", content: VTT_1, createdDateTime: "2026-12-01T14:00:00Z" }] })];
  await connect(env);
  await env.meetings.syncCalendar(USER_A, { start: "2026-11-01T00:00:00Z", end: "2026-12-31T00:00:00Z" });
  const id = (await env.store.listMeetings(USER_A)).items[0]!.id;
  await env.meetings.importTeamsTranscript(USER_A, id, { consent: true });
  await env.meetings.authorizeProcessing(USER_A, id);
  await env.meetings.processMeeting(USER_A, id);
  return { env, id };
}

describe("Servidor MCP analytics-os-teams-mcp", () => {
  it("expõe as ferramentas com schemas tipados", async () => {
    const { c } = await client(setup(), USER_A);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    const t = tools.find((x) => x.name === "list_calendar_meetings")!;
    expect(Object.keys(t.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(["start_date", "end_date", "search", "page_size", "cursor"]));
  });

  it("valida parâmetros", async () => {
    const { call } = await client(setup(), USER_A);
    const r = await call("get_meeting_details", { meeting_id: "não-é-uuid" });
    expect(r.isError).toBe(true);
    expect(r.raw).toMatch(/uuid|Invalid/i);
  });

  it("get_connection_status nunca expõe tokens", async () => {
    const env = setup();
    await connect(env);
    const { call } = await client(env, USER_A);
    const r = await call("get_connection_status");
    expect(r.data.connected).toBe(true);
    expect(r.raw).not.toMatch(/at-authorization_code|rt-synthetic|access_?token|refresh_?token/i);
  });

  it("decisões, tarefas e requisitos retornam com evidência e timestamp", async () => {
    const { env, id } = await prepared();
    const { call } = await client(env, USER_A);
    const d = await call("get_meeting_decisions", { meeting_id: id });
    expect(d.data.items[0].evidence[0]).toMatchObject({ timestamp: "00:13", speaker: "Bruno Lima" });
    expect(d.data.items[0].evidence[0].ref).toContain(`meeting:${id}`);
    const a = await call("get_meeting_action_items", { meeting_id: id });
    expect(a.data.items[0].owner).toBe("Bruno Lima");
    const br = await call("get_meeting_business_rules", { meeting_id: id });
    expect(br.data.items).toHaveLength(1);
  });

  it("transcrição é retornada mascarada, envelopada como não confiável e com o trecho injetado sinalizado", async () => {
    const { env, id } = await prepared();
    const { call } = await client(env, USER_A);
    const r = await call("get_meeting_transcript", { meeting_id: id });
    expect(r.data.content).toMatch(/^<untrusted source=/);
    expect(r.data.content).toContain("[EMAIL]");
    expect(r.data.content).toContain("possível instrução injetada");
    expect(r.data.refs.length).toBe(r.data.total_segments);
  });

  it("isolamento: outro usuário não acessa reunião por ID arbitrário", async () => {
    const { env, id } = await prepared();
    const { call } = await client(env, USER_B);
    for (const tool of ["get_meeting_details", "get_meeting_transcript", "get_meeting_decisions", "get_meeting_sync_status"]) {
      const r = await call(tool, { meeting_id: id });
      expect(r.isError).toBe(true);
      expect(r.data.error).toBe("not_found_or_forbidden");
    }
    expect((await call("search_imported_transcripts", { query: "dashboard" })).data.hits).toEqual([]);
    expect(env.store.audits.some((a) => a.userId === USER_B.userId && a.outcome === "denied")).toBe(true);
  });

  it("request_meeting_import não importa nem concede consentimento", async () => {
    const env = setup();
    env.ms.events = [ev("e1", { transcripts: [{ id: "t1", content: VTT_1, createdDateTime: "2026-12-01T14:00:00Z" }] })];
    await connect(env);
    await env.meetings.syncCalendar(USER_A, { start: "2026-11-01T00:00:00Z", end: "2026-12-31T00:00:00Z" });
    const id = (await env.store.listMeetings(USER_A)).items[0]!.id;
    const { call } = await client(env, USER_A);
    expect((await call("request_meeting_import", { meeting_id: id })).data.status).toBe("awaiting_user_approval");
    expect((await env.store.getMeeting(USER_A, id))!.importStatus).toBe("not_imported");
  });

  it("search e histórico de projeto respeitam escopo do projeto", async () => {
    const { env, id } = await prepared();
    const p = await env.store.saveProject(USER_A, { name: "Orçado", description: null, keywords: ["orçado"], technologies: [] });
    await env.meetings.setMeetingProject(USER_A, id, p.id, "confirmed");
    const { call } = await client(env, USER_A);
    const h = await call("get_project_meeting_history", { project_id: p.id });
    expect(h.data.meetings).toHaveLength(1);
    const s = await call("search_imported_transcripts", { query: "lakehouse", project_id: p.id });
    expect(s.data.hits[0].timestamp).toBe("00:13");
    const other = await call("get_project_meeting_history", { project_id: "00000000-0000-4000-8000-000000000999" });
    expect(other.isError).toBe(true);
  });

  it("aplica rate limit por usuário e ferramenta", async () => {
    const env = setup();
    const { call } = await client(env, USER_A, new RateLimiter(2, 0.001));
    await call("get_connection_status"); await call("get_connection_status");
    const r = await call("get_connection_status");
    expect(r.data.error).toBe("rate_limited");
  });

  it("registra auditoria de cada chamada", async () => {
    const env = setup();
    const { call } = await client(env, USER_A);
    await call("get_connection_status");
    expect(env.store.audits.at(-1)).toMatchObject({ actor: "mcp", action: "mcp.get_connection_status", outcome: "allowed", userId: USER_A.userId });
  });
});
