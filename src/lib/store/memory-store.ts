import { randomUUID } from "node:crypto";
import type {
  Artifact, AuditEntry, AuthContext, ChangeEvent, Connection, ImportRule, Meeting, Project, Segment, SyncRun, Transcript,
} from "@/lib/domain/types";
import type { Job, MeetingFilter, Store, WebhookSubscription } from "./store";

const owns = (ctx: AuthContext, r: { workspaceId: string; userId?: string }) =>
  r.workspaceId === ctx.workspaceId && (r.userId === undefined || r.userId === ctx.userId);

/** Implementação em memória — usada em testes e desenvolvimento local sem Supabase. */
export class MemoryStore implements Store {
  connections: Connection[] = [];
  tokens = new Map<string, { cipher: string; expiresAt: number }>();
  oauthStates = new Map<string, { workspaceId: string; userId: string; verifierCipher: string; scopes: string[]; expiresAt: number }>();
  projects: Project[] = [];
  meetings: Meeting[] = [];
  transcripts: (Transcript & { raw: string })[] = [];
  segments: Segment[] = [];
  artifacts: Artifact[] = [];
  links: { workspaceId: string; meetingId: string; projectId: string; status: "suggested" | "confirmed" | "rejected"; confidence: number | null; rationale: string | null }[] = [];
  changes: ChangeEvent[] = [];
  rules: ImportRule[] = [];
  runs: SyncRun[] = [];
  seen = new Set<string>();
  subs: WebhookSubscription[] = [];
  jobs: Job[] = [];
  audits: AuditEntry[] = [];
  mcpKeys = new Map<string, AuthContext>();

  async getConnection(ctx: AuthContext) { return this.connections.find((c) => owns(ctx, c)) ?? null; }
  async saveConnection(conn: Connection) {
    const i = this.connections.findIndex((c) => c.id === conn.id);
    if (i >= 0) this.connections[i] = conn; else this.connections.push(conn);
    return conn;
  }
  async saveEncryptedTokens(id: string, cipher: string, expiresAt: number) { this.tokens.set(id, { cipher, expiresAt }); }
  async getEncryptedTokens(id: string) { return this.tokens.get(id) ?? null; }
  async deleteTokens(id: string) { this.tokens.delete(id); }
  async saveOAuthState(s: { state: string; workspaceId: string; userId: string; verifierCipher: string; scopes: string[]; expiresAt: number }) {
    const { state, ...rest } = s; this.oauthStates.set(state, rest);
  }
  async consumeOAuthState(state: string) { const s = this.oauthStates.get(state) ?? null; this.oauthStates.delete(state); return s; }

  async listProjects(ctx: AuthContext) { return this.projects.filter((p) => p.workspaceId === ctx.workspaceId); }
  async saveProject(ctx: AuthContext, p: Omit<Project, "id" | "workspaceId"> & { id?: string }) {
    const project: Project = { ...p, id: p.id ?? randomUUID(), workspaceId: ctx.workspaceId };
    const i = this.projects.findIndex((x) => x.id === project.id && x.workspaceId === ctx.workspaceId);
    if (i >= 0) this.projects[i] = project; else this.projects.push(project);
    return project;
  }

  async upsertMeeting(ctx: AuthContext, m: Omit<Meeting, "id"> & { id?: string }) {
    const existing = m.externalEventId
      ? this.meetings.find((x) => owns(ctx, x) && x.externalEventId === m.externalEventId)
      : m.id ? this.meetings.find((x) => owns(ctx, x) && x.id === m.id) : undefined;
    if (existing) {
      // preserva estados controlados pelo usuário/pipeline
      Object.assign(existing, { ...m, id: existing.id, importStatus: existing.importStatus, processingStatus: existing.processingStatus,
        aiProcessingAuthorized: existing.aiProcessingAuthorized, suggestedProjectId: existing.suggestedProjectId ?? m.suggestedProjectId });
      return existing;
    }
    const meeting: Meeting = { ...m, id: m.id ?? randomUUID(), workspaceId: ctx.workspaceId, userId: ctx.userId };
    this.meetings.push(meeting);
    return meeting;
  }
  async getMeeting(ctx: AuthContext, id: string) { return this.meetings.find((m) => owns(ctx, m) && m.id === id) ?? null; }
  async findMeetingByExternal(ctx: AuthContext, ext: string) {
    return this.meetings.find((m) => owns(ctx, m) && m.externalOnlineMeetingId === ext) ?? null;
  }
  async listMeetings(ctx: AuthContext, f: MeetingFilter = {}) {
    let items = this.meetings.filter((m) => owns(ctx, m));
    if (f.from) items = items.filter((m) => !m.startsAt || m.startsAt >= f.from!);
    if (f.to) items = items.filter((m) => !m.startsAt || m.startsAt <= f.to!);
    if (f.projectId) {
      const ids = new Set(this.links.filter((l) => l.projectId === f.projectId && l.status !== "rejected").map((l) => l.meetingId));
      items = items.filter((m) => ids.has(m.id) || m.suggestedProjectId === f.projectId);
    }
    if (f.organizer) items = items.filter((m) => `${m.organizerName ?? ""} ${m.organizerEmail ?? ""}`.toLowerCase().includes(f.organizer!.toLowerCase()));
    if (f.keyword) items = items.filter((m) => m.title.toLowerCase().includes(f.keyword!.toLowerCase()));
    if (f.transcript === "with") items = items.filter((m) => m.transcriptAvailability === "available" || m.importStatus === "imported");
    if (f.transcript === "without") items = items.filter((m) => m.transcriptAvailability === "none");
    if (f.importStatus) items = items.filter((m) => m.importStatus === f.importStatus);
    if (f.onlyErrors) items = items.filter((m) => m.importStatus === "failed" || m.processingStatus === "failed");
    if (f.onlyNoPermission) items = items.filter((m) => m.transcriptAvailability === "permission_required" || m.transcriptAvailability === "disabled_by_admin");
    items = [...items].sort((a, b) => (b.startsAt ?? "").localeCompare(a.startsAt ?? ""));
    const offset = f.cursor ? Number(f.cursor) : 0;
    const limit = f.limit ?? 50;
    const page = items.slice(offset, offset + limit);
    return { items: page, nextCursor: offset + limit < items.length ? String(offset + limit) : null };
  }
  async updateMeeting(ctx: AuthContext, id: string, patch: Partial<Meeting>) {
    const m = await this.getMeeting(ctx, id);
    if (!m) throw new Error("meeting_not_found");
    const { id: _i, workspaceId: _w, userId: _u, ...safe } = patch;
    Object.assign(m, safe);
    return m;
  }
  async deleteMeetingContent(ctx: AuthContext, meetingId: string) {
    const m = await this.getMeeting(ctx, meetingId);
    if (!m) throw new Error("meeting_not_found");
    this.transcripts = this.transcripts.filter((t) => t.meetingId !== meetingId);
    this.segments = this.segments.filter((s) => s.meetingId !== meetingId);
    this.artifacts = this.artifacts.filter((a) => a.meetingId !== meetingId);
    m.importStatus = "not_imported"; m.processingStatus = "idle"; m.aiProcessingAuthorized = false;
  }

  async findTranscriptByHash(ctx: AuthContext, meetingId: string, sha: string) {
    return this.transcripts.find((t) => owns(ctx, t) && t.meetingId === meetingId && t.contentSha256 === sha) ?? null;
  }
  async saveTranscript(ctx: AuthContext, t: Omit<Transcript, "id">, raw: string, segs: Omit<Segment, "id" | "transcriptId">[]) {
    if (t.workspaceId !== ctx.workspaceId || t.userId !== ctx.userId) throw new Error("scope_violation");
    const transcript = { ...t, id: randomUUID(), raw };
    this.transcripts.push(transcript);
    for (const s of segs) this.segments.push({ ...s, id: randomUUID(), transcriptId: transcript.id });
    const { raw: _r, ...out } = transcript;
    return out;
  }
  async listTranscripts(ctx: AuthContext, meetingId: string) {
    return this.transcripts.filter((t) => owns(ctx, t) && t.meetingId === meetingId).map(({ raw: _r, ...t }) => t);
  }
  async getSegments(ctx: AuthContext, meetingId: string) {
    if (!(await this.getMeeting(ctx, meetingId))) return [];
    return this.segments.filter((s) => s.meetingId === meetingId).sort((a, b) => a.seq - b.seq);
  }
  async searchSegments(ctx: AuthContext, query: string, limit: number, projectId?: string) {
    const q = query.toLowerCase();
    let meetings = this.meetings.filter((m) => owns(ctx, m) && m.importStatus === "imported");
    if (projectId) {
      const ids = new Set(this.links.filter((l) => l.projectId === projectId && l.status === "confirmed").map((l) => l.meetingId));
      meetings = meetings.filter((m) => ids.has(m.id));
    }
    const byId = new Map(meetings.map((m) => [m.id, m]));
    return this.segments
      .filter((s) => byId.has(s.meetingId) && s.maskedText.toLowerCase().includes(q))
      .slice(0, limit)
      .map((s) => ({ ...s, meetingTitle: byId.get(s.meetingId)!.title }));
  }

  async saveArtifacts(ctx: AuthContext, arts: Omit<Artifact, "id">[]) {
    const out = arts.map((a) => {
      if (a.workspaceId !== ctx.workspaceId) throw new Error("scope_violation");
      return { ...a, id: randomUUID() };
    });
    this.artifacts.push(...out);
    return out;
  }
  async listArtifacts(ctx: AuthContext, q: { meetingId?: string; projectId?: string; kind?: Artifact["kind"] }) {
    const visibleMeetings = new Set(this.meetings.filter((m) => owns(ctx, m)).map((m) => m.id));
    return this.artifacts.filter((a) => a.workspaceId === ctx.workspaceId && visibleMeetings.has(a.meetingId)
      && (!q.meetingId || a.meetingId === q.meetingId) && (!q.projectId || a.projectId === q.projectId) && (!q.kind || a.kind === q.kind));
  }
  async updateArtifact(ctx: AuthContext, id: string, patch: Partial<Pick<Artifact, "content" | "owner" | "dueDate" | "reviewStatus">>) {
    const a = (await this.listArtifacts(ctx, {})).find((x) => x.id === id);
    if (!a) throw new Error("artifact_not_found");
    Object.assign(a, patch);
    return a;
  }
  async linkMeetingProject(ctx: AuthContext, meetingId: string, projectId: string, status: "suggested" | "confirmed" | "rejected", confidence: number | null, rationale: string | null) {
    if (!(await this.getMeeting(ctx, meetingId))) throw new Error("meeting_not_found");
    if (!this.projects.some((p) => p.id === projectId && p.workspaceId === ctx.workspaceId)) throw new Error("project_not_found");
    const i = this.links.findIndex((l) => l.meetingId === meetingId && l.projectId === projectId);
    const link = { workspaceId: ctx.workspaceId, meetingId, projectId, status, confidence, rationale };
    if (i >= 0) this.links[i] = link; else this.links.push(link);
  }
  async listProjectMeetings(ctx: AuthContext, projectId: string) {
    const ids = new Set(this.links.filter((l) => l.workspaceId === ctx.workspaceId && l.projectId === projectId && l.status === "confirmed").map((l) => l.meetingId));
    return this.meetings.filter((m) => owns(ctx, m) && ids.has(m.id)).sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
  }
  async listCorrectedLinks(ctx: AuthContext) {
    return this.links.filter((l) => l.workspaceId === ctx.workspaceId && l.status !== "suggested").flatMap((l) => {
      const m = this.meetings.find((x) => x.id === l.meetingId && owns(ctx, x));
      return m ? [{ meetingTitle: m.title, projectId: l.projectId, status: l.status as "confirmed" | "rejected" }] : [];
    });
  }
  async saveChangeEvents(ctx: AuthContext, events: Omit<ChangeEvent, "id">[]) {
    const out = events.map((e) => ({ ...e, id: randomUUID(), workspaceId: ctx.workspaceId }));
    this.changes.push(...out);
    return out;
  }
  async listChangeEvents(ctx: AuthContext, projectId: string) {
    return this.changes.filter((c) => c.workspaceId === ctx.workspaceId && c.projectId === projectId);
  }

  async setChangeApproval(ctx: AuthContext, id: string, status: "approved" | "rejected") {
    const c = this.changes.find((x) => x.id === id && x.workspaceId === ctx.workspaceId);
    if (!c) throw new Error("change_not_found");
    c.approvalStatus = status;
  }
  async listRules(ctx: AuthContext) { return this.rules.filter((r) => owns(ctx, r)); }
  async saveRule(ctx: AuthContext, r: Omit<ImportRule, "id" | "workspaceId" | "userId"> & { id?: string }) {
    const rule: ImportRule = { ...r, id: r.id ?? randomUUID(), workspaceId: ctx.workspaceId, userId: ctx.userId };
    const i = this.rules.findIndex((x) => x.id === rule.id && owns(ctx, x));
    if (r.id && i < 0) throw new Error("rule_not_found");
    if (i >= 0) this.rules[i] = rule; else this.rules.push(rule);
    return rule;
  }
  async deleteRule(ctx: AuthContext, id: string) { this.rules = this.rules.filter((r) => !(r.id === id && owns(ctx, r))); }

  async startSyncRun(ctx: AuthContext, connectionId: string, kind: SyncRun["kind"]) {
    const run: SyncRun = { id: randomUUID(), connectionId, workspaceId: ctx.workspaceId, userId: ctx.userId, kind, status: "running",
      itemsSeen: 0, itemsUpserted: 0, startedAt: new Date().toISOString(), finishedAt: null, errors: [] };
    this.runs.push(run);
    return run;
  }
  async finishSyncRun(_ctx: AuthContext, run: SyncRun) { const i = this.runs.findIndex((r) => r.id === run.id); if (i >= 0) this.runs[i] = run; }
  async listSyncRuns(ctx: AuthContext, limit: number) { return this.runs.filter((r) => owns(ctx, r)).slice(-limit).reverse(); }
  async markNotificationSeen(key: string) { if (this.seen.has(key)) return false; this.seen.add(key); return true; }
  async findSubscription(ext: string) { return this.subs.find((s) => s.externalSubscriptionId === ext) ?? null; }
  async saveSubscription(s: Omit<WebhookSubscription, "id"> & { id?: string }) {
    const sub = { ...s, id: s.id ?? randomUUID() };
    const i = this.subs.findIndex((x) => x.id === sub.id);
    if (i >= 0) this.subs[i] = sub; else this.subs.push(sub);
    return sub;
  }
  async listSubscriptionsExpiringBefore(iso: string) { return this.subs.filter((s) => s.status === "active" && s.expiresAt < iso); }
  async enqueueJob(j: Omit<Job, "id" | "status" | "attempts" | "lastError">) {
    const existing = this.jobs.find((x) => x.idempotencyKey === j.idempotencyKey);
    if (existing) return { job: existing, created: false };
    const job: Job = { ...j, id: randomUUID(), status: "queued", attempts: 0, lastError: null };
    this.jobs.push(job);
    return { job, created: true };
  }
  async claimJobs(now: string, limit: number) {
    const ready = this.jobs.filter((j) => j.status === "queued" && j.runAfter <= now).slice(0, limit);
    for (const j of ready) { j.status = "running"; j.attempts += 1; }
    return ready;
  }
  async completeJob(id: string) { const j = this.jobs.find((x) => x.id === id); if (j) j.status = "succeeded"; }
  async failJob(id: string, error: string, retryAt: string | null) {
    const j = this.jobs.find((x) => x.id === id); if (!j) return;
    j.lastError = error;
    if (retryAt && j.attempts < j.maxAttempts) { j.status = "queued"; j.runAfter = retryAt; } else j.status = "dead";
  }
  async audit(e: AuditEntry) { this.audits.push(e); }
  async resolveMcpKey(hash: string) { return this.mcpKeys.get(hash) ?? null; }
  async createMcpKey(ctx: AuthContext, hash: string, _label: string) { this.mcpKeys.set(hash, { ...ctx }); }
}
