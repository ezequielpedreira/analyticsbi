import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Artifact, AuditEntry, AuthContext, ChangeEvent, Connection, ImportRule, Meeting, Project, Segment, SyncRun, Transcript,
} from "@/lib/domain/types";
import type { Job, MeetingFilter, Store, WebhookSubscription } from "./store";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

/**
 * Implementação Supabase. Usa a service role APENAS no servidor e SEMPRE filtra por
 * workspace_id/user_id do AuthContext (validação de autorização no backend, além do RLS).
 */
export class SupabaseStore implements Store {
  constructor(private readonly db: SupabaseClient) {}

  private ok<T>(r: { data: T; error: { message: string } | null }): NonNullable<T> {
    if (r.error) throw new Error(`db: ${r.error.message}`);
    return r.data as NonNullable<T>; // maybeSingle pode retornar null: chamadores tipam como Row | null
  }

  // ---------------------------------------------------------------- conexões
  async getConnection(ctx: AuthContext) {
    const r = this.ok(await this.db.from("integration_connections").select("*").eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).eq("provider", "microsoft").maybeSingle());
    return r ? toConnection(r) : null;
  }
  async saveConnection(c: Connection) {
    const row = { id: c.id, workspace_id: c.workspaceId, user_id: c.userId, provider: c.provider, ms_tenant_id: c.msTenantId, ms_user_id: c.msUserId,
      ms_user_principal_name: c.msUserPrincipalName, ms_display_name: c.msDisplayName, status: c.status, granted_scopes: c.grantedScopes,
      last_sync_at: c.lastSyncAt, last_error: c.lastError, sync_mode: c.syncMode, updated_at: new Date().toISOString() };
    return toConnection(this.ok(await this.db.from("integration_connections").upsert(row, { onConflict: "workspace_id,user_id,provider" }).select().single()));
  }
  async saveEncryptedTokens(id: string, cipher: string, expiresAt: number) {
    this.ok(await this.db.rpc("vault_save_tokens", { p_connection: id, p_cipher: cipher, p_expires: new Date(expiresAt).toISOString() }));
  }
  async getEncryptedTokens(id: string) {
    const rows = this.ok(await this.db.rpc("vault_get_tokens", { p_connection: id })) as Row[] | null;
    const r = rows?.[0];
    return r ? { cipher: r.ciphertext as string, expiresAt: new Date(r.access_expires_at).getTime() } : null;
  }
  async deleteTokens(id: string) { this.ok(await this.db.rpc("vault_delete_tokens", { p_connection: id })); }
  async saveOAuthState(s: { state: string; workspaceId: string; userId: string; verifierCipher: string; scopes: string[]; expiresAt: number }) {
    this.ok(await this.db.rpc("vault_save_oauth_state", { p_state: s.state, p_ws: s.workspaceId, p_user: s.userId, p_verifier: s.verifierCipher, p_scopes: s.scopes, p_expires: new Date(s.expiresAt).toISOString() }));
  }
  async consumeOAuthState(state: string) {
    const rows = this.ok(await this.db.rpc("vault_consume_oauth_state", { p_state: state })) as Row[] | null;
    const r = rows?.[0];
    return r ? { workspaceId: r.workspace_id, userId: r.user_id, verifierCipher: r.code_verifier_cipher, scopes: r.requested_scopes, expiresAt: new Date(r.expires_at).getTime() } : null;
  }

  // ---------------------------------------------------------------- projetos
  async listProjects(ctx: AuthContext) {
    return (this.ok(await this.db.from("projects").select("*").eq("workspace_id", ctx.workspaceId).order("name")) as Row[]).map(toProject);
  }
  async saveProject(ctx: AuthContext, p: Omit<Project, "id" | "workspaceId"> & { id?: string }) {
    const row = { ...(p.id ? { id: p.id } : {}), workspace_id: ctx.workspaceId, name: p.name, description: p.description, keywords: p.keywords, technologies: p.technologies, created_by: ctx.userId };
    return toProject(this.ok(await this.db.from("projects").upsert(row).select().single()));
  }

  // ---------------------------------------------------------------- reuniões
  private async sourceId(ctx: AuthContext, kind: Meeting["source"]) {
    const found = this.ok(await this.db.from("meeting_sources").select("id").eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).eq("kind", kind).limit(1).maybeSingle()) as Row | null;
    if (found) return found.id as string;
    return (this.ok(await this.db.from("meeting_sources").insert({ workspace_id: ctx.workspaceId, user_id: ctx.userId, kind }).select("id").single()) as Row).id as string;
  }
  async upsertMeeting(ctx: AuthContext, m: Omit<Meeting, "id"> & { id?: string }) {
    const existing = m.externalEventId
      ? (this.ok(await this.db.from("meetings").select("id").eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).eq("external_event_id", m.externalEventId).maybeSingle()) as Row | null)
      : null;
    const base = { workspace_id: ctx.workspaceId, user_id: ctx.userId, ms_tenant_id: m.msTenantId, external_event_id: m.externalEventId, join_web_url: m.joinWebUrl,
      title: m.title, starts_at: m.startsAt, ends_at: m.endsAt, organizer_name: m.organizerName, organizer_email: m.organizerEmail, user_role: m.userRole,
      is_recurring: m.isRecurring, last_synced_at: m.lastSyncedAt, updated_at: new Date().toISOString() };
    let row: Row;
    if (existing) {
      row = this.ok(await this.db.from("meetings").update(base).eq("id", existing.id).eq("workspace_id", ctx.workspaceId).select().single());
    } else {
      row = this.ok(await this.db.from("meetings").insert({ ...base, source_id: await this.sourceId(ctx, m.source), external_online_meeting_id: m.externalOnlineMeetingId,
        transcript_availability: m.transcriptAvailability, import_status: m.importStatus, processing_status: m.processingStatus,
        ai_processing_authorized: m.aiProcessingAuthorized, suggested_project_id: m.suggestedProjectId }).select().single());
    }
    if (m.participants.length) {
      await this.db.from("meeting_participants").delete().eq("meeting_id", row.id);
      const parts = m.participants.filter((p) => p.email).map((p) => ({ meeting_id: row.id, workspace_id: ctx.workspaceId, display_name: p.displayName, email: p.email }));
      if (parts.length) this.ok(await this.db.from("meeting_participants").upsert(parts, { onConflict: "meeting_id,email" }));
    }
    return { ...toMeeting(row, m.source), participants: m.participants };
  }
  private meetingSelect = "*, meeting_sources(kind), meeting_participants(display_name,email)";
  async getMeeting(ctx: AuthContext, id: string) {
    const r = this.ok(await this.db.from("meetings").select(this.meetingSelect).eq("id", id).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).maybeSingle()) as Row | null;
    return r ? toMeeting(r) : null;
  }
  async findMeetingByExternal(ctx: AuthContext, ext: string) {
    const r = this.ok(await this.db.from("meetings").select(this.meetingSelect).eq("external_online_meeting_id", ext).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).maybeSingle()) as Row | null;
    return r ? toMeeting(r) : null;
  }
  async listMeetings(ctx: AuthContext, f: MeetingFilter = {}) {
    const limit = Math.min(f.limit ?? 50, 500); const offset = f.cursor ? Number(f.cursor) : 0;
    let q = this.db.from("meetings").select(this.meetingSelect).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId);
    if (f.from) q = q.gte("starts_at", f.from);
    if (f.to) q = q.lte("starts_at", f.to);
    if (f.projectId) q = q.eq("suggested_project_id", f.projectId);
    if (f.organizer) q = q.or(`organizer_name.ilike.%${esc(f.organizer)}%,organizer_email.ilike.%${esc(f.organizer)}%`);
    if (f.keyword) q = q.ilike("title", `%${esc(f.keyword)}%`);
    if (f.transcript === "with") q = q.or("transcript_availability.eq.available,import_status.eq.imported");
    if (f.transcript === "without") q = q.eq("transcript_availability", "none");
    if (f.importStatus) q = q.eq("import_status", f.importStatus);
    if (f.onlyErrors) q = q.or("import_status.eq.failed,processing_status.eq.failed");
    if (f.onlyNoPermission) q = q.in("transcript_availability", ["permission_required", "disabled_by_admin"]);
    const rows = this.ok(await q.order("starts_at", { ascending: false, nullsFirst: false }).range(offset, offset + limit)) as Row[];
    return { items: rows.slice(0, limit).map((r) => toMeeting(r)), nextCursor: rows.length > limit ? String(offset + limit) : null };
  }
  async updateMeeting(ctx: AuthContext, id: string, patch: Partial<Meeting>) {
    const map: Record<string, string> = { externalOnlineMeetingId: "external_online_meeting_id", transcriptAvailability: "transcript_availability",
      importStatus: "import_status", processingStatus: "processing_status", aiProcessingAuthorized: "ai_processing_authorized",
      suggestedProjectId: "suggested_project_id", lastSyncedAt: "last_synced_at", title: "title" };
    const row: Row = { updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(patch)) if (map[k]) row[map[k]!] = v;
    this.ok(await this.db.from("meetings").update(row).eq("id", id).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId));
    const m = await this.getMeeting(ctx, id);
    if (!m) throw new Error("meeting_not_found");
    return m;
  }
  async deleteMeetingContent(ctx: AuthContext, meetingId: string) {
    const m = await this.getMeeting(ctx, meetingId);
    if (!m) throw new Error("meeting_not_found");
    const ts = this.ok(await this.db.from("meeting_transcripts").select("storage_path").eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId)) as Row[];
    const paths = ts.map((t) => t.storage_path).filter(Boolean);
    if (paths.length) await this.db.storage.from("transcripts").remove(paths);
    this.ok(await this.db.from("meeting_artifacts").delete().eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId));
    this.ok(await this.db.from("meeting_transcripts").delete().eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId));
    await this.updateMeeting(ctx, meetingId, { importStatus: "not_imported", processingStatus: "idle", aiProcessingAuthorized: false });
  }

  // ---------------------------------------------------------------- transcrições
  async findTranscriptByHash(ctx: AuthContext, meetingId: string, sha: string) {
    const r = this.ok(await this.db.from("meeting_transcripts").select("*").eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).eq("content_sha256", sha).maybeSingle()) as Row | null;
    return r ? toTranscript(r) : null;
  }
  async saveTranscript(ctx: AuthContext, t: Omit<Transcript, "id">, raw: string, segs: Omit<Segment, "id" | "transcriptId">[]) {
    if (t.workspaceId !== ctx.workspaceId || t.userId !== ctx.userId) throw new Error("scope_violation");
    const path = `${ctx.workspaceId}/${t.meetingId}/${t.contentSha256}.txt`;
    const up = await this.db.storage.from("transcripts").upload(path, raw, { contentType: "text/plain; charset=utf-8", upsert: true });
    if (up.error) throw new Error(`storage: ${up.error.message}`);
    const row = this.ok(await this.db.from("meeting_transcripts").insert({ meeting_id: t.meetingId, workspace_id: t.workspaceId, user_id: t.userId,
      external_transcript_id: t.externalTranscriptId, content_format: t.contentFormat, speaker_attributed: t.speakerAttributed, content_sha256: t.contentSha256,
      storage_path: path, masked: t.masked, injection_flags: t.injectionFlags }).select().single()) as Row;
    for (let i = 0; i < segs.length; i += 500) {
      this.ok(await this.db.from("transcript_segments").insert(segs.slice(i, i + 500).map((s) => ({ transcript_id: row.id, meeting_id: s.meetingId,
        workspace_id: ctx.workspaceId, seq: s.seq, start_ms: s.startMs, end_ms: s.endMs, speaker: s.speaker, text: s.text, masked_text: s.maskedText,
        suspicious_instruction: s.suspiciousInstruction }))));
    }
    return toTranscript(row);
  }
  async listTranscripts(ctx: AuthContext, meetingId: string) {
    return (this.ok(await this.db.from("meeting_transcripts").select("*").eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId)) as Row[]).map(toTranscript);
  }
  async getSegments(ctx: AuthContext, meetingId: string) {
    if (!(await this.getMeeting(ctx, meetingId))) return [];
    return (this.ok(await this.db.from("transcript_segments").select("*").eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId).order("seq")) as Row[]).map(toSegment);
  }
  async searchSegments(ctx: AuthContext, query: string, limit: number, projectId?: string) {
    let meetingQ = this.db.from("meetings").select("id,title").eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).eq("import_status", "imported");
    if (projectId) meetingQ = meetingQ.eq("suggested_project_id", projectId);
    const meetings = this.ok(await meetingQ.limit(1000)) as Row[];
    if (!meetings.length) return [];
    const titles = new Map(meetings.map((m) => [m.id as string, m.title as string]));
    const rows = this.ok(await this.db.from("transcript_segments").select("*").eq("workspace_id", ctx.workspaceId).in("meeting_id", [...titles.keys()])
      .ilike("masked_text", `%${esc(query)}%`).limit(limit)) as Row[];
    return rows.map((r) => ({ ...toSegment(r), meetingTitle: titles.get(r.meeting_id)! }));
  }

  // ---------------------------------------------------------------- artefatos
  async saveArtifacts(ctx: AuthContext, arts: Omit<Artifact, "id">[]) {
    const out: Artifact[] = [];
    for (const a of arts) {
      if (a.workspaceId !== ctx.workspaceId) throw new Error("scope_violation");
      const row = this.ok(await this.db.from("meeting_artifacts").insert({ meeting_id: a.meetingId, workspace_id: a.workspaceId, project_id: a.projectId, kind: a.kind,
        artifact_key: a.artifactKey, content: a.content, owner: a.owner, due_date: isoDateOrNull(a.dueDate), confidence: a.confidence, review_status: a.reviewStatus }).select().single()) as Row;
      if (a.evidence.length) this.ok(await this.db.from("meeting_evidence").insert(a.evidence.map((e) => ({ artifact_id: row.id, segment_id: e.segmentId, workspace_id: ctx.workspaceId, quote: e.quote, start_ms: e.startMs }))));
      out.push({ ...a, id: row.id });
    }
    return out;
  }
  async listArtifacts(ctx: AuthContext, q: { meetingId?: string; projectId?: string; kind?: Artifact["kind"] }) {
    let s = this.db.from("meeting_artifacts").select("*, meetings!inner(user_id), meeting_evidence(segment_id, quote, start_ms, transcript_segments(speaker))")
      .eq("workspace_id", ctx.workspaceId).eq("meetings.user_id", ctx.userId);
    if (q.meetingId) s = s.eq("meeting_id", q.meetingId);
    if (q.projectId) s = s.eq("project_id", q.projectId);
    if (q.kind) s = s.eq("kind", q.kind);
    return (this.ok(await s.order("created_at")) as Row[]).map(toArtifact);
  }
  async updateArtifact(ctx: AuthContext, id: string, patch: Partial<Pick<Artifact, "content" | "owner" | "dueDate" | "reviewStatus">>) {
    const row: Row = { updated_at: new Date().toISOString(), reviewed_by: ctx.userId };
    if (patch.content !== undefined) row.content = patch.content;
    if (patch.owner !== undefined) row.owner = patch.owner;
    if (patch.dueDate !== undefined) row.due_date = isoDateOrNull(patch.dueDate);
    if (patch.reviewStatus) row.review_status = patch.reviewStatus;
    const visible = (await this.listArtifacts(ctx, {})).some((a) => a.id === id);
    if (!visible) throw new Error("artifact_not_found");
    this.ok(await this.db.from("meeting_artifacts").update(row).eq("id", id).eq("workspace_id", ctx.workspaceId));
    return (await this.listArtifacts(ctx, {})).find((a) => a.id === id)!;
  }
  async linkMeetingProject(ctx: AuthContext, meetingId: string, projectId: string, status: "suggested" | "confirmed" | "rejected", confidence: number | null, rationale: string | null) {
    if (!(await this.getMeeting(ctx, meetingId))) throw new Error("meeting_not_found");
    if (!(await this.listProjects(ctx)).some((p) => p.id === projectId)) throw new Error("project_not_found");
    this.ok(await this.db.from("meeting_project_links").upsert({ meeting_id: meetingId, project_id: projectId, workspace_id: ctx.workspaceId, status, confidence, rationale, decided_by: status === "suggested" ? null : ctx.userId }));
    if (status === "confirmed") this.ok(await this.db.from("meeting_artifacts").update({ project_id: projectId }).eq("meeting_id", meetingId).eq("workspace_id", ctx.workspaceId));
  }
  async listProjectMeetings(ctx: AuthContext, projectId: string) {
    const links = this.ok(await this.db.from("meeting_project_links").select("meeting_id").eq("workspace_id", ctx.workspaceId).eq("project_id", projectId).eq("status", "confirmed")) as Row[];
    if (!links.length) return [];
    const rows = this.ok(await this.db.from("meetings").select(this.meetingSelect).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).in("id", links.map((l) => l.meeting_id)).order("starts_at")) as Row[];
    return rows.map((r) => toMeeting(r));
  }
  async listCorrectedLinks(ctx: AuthContext) {
    const rows = this.ok(await this.db.from("meeting_project_links").select("project_id, status, meetings!inner(title, user_id)").eq("workspace_id", ctx.workspaceId).eq("meetings.user_id", ctx.userId).neq("status", "suggested").limit(500)) as Row[];
    return rows.map((r) => ({ meetingTitle: r.meetings.title as string, projectId: r.project_id as string, status: r.status as "confirmed" | "rejected" }));
  }
  async saveChangeEvents(ctx: AuthContext, events: Omit<ChangeEvent, "id">[]) {
    if (!events.length) return [];
    const rows = this.ok(await this.db.from("meeting_change_events").insert(events.map((e) => ({ workspace_id: ctx.workspaceId, project_id: e.projectId, change_type: e.changeType,
      artifact_kind: e.artifactKind, artifact_key: e.artifactKey, previous_value: e.previousValue, proposed_value: e.proposedValue, source_meeting_id: e.sourceMeetingId,
      previous_meeting_id: e.previousMeetingId, evidence_quote: e.evidenceQuote, evidence_start_ms: e.evidenceStartMs, approval_status: e.approvalStatus }))).select()) as Row[];
    return rows.map(toChange);
  }
  async listChangeEvents(ctx: AuthContext, projectId: string) {
    return (this.ok(await this.db.from("meeting_change_events").select("*").eq("workspace_id", ctx.workspaceId).eq("project_id", projectId).order("identified_at")) as Row[]).map(toChange);
  }

  async setChangeApproval(ctx: AuthContext, id: string, status: "approved" | "rejected") {
    this.ok(await this.db.from("meeting_change_events").update({ approval_status: status }).eq("id", id).eq("workspace_id", ctx.workspaceId));
  }

  // ---------------------------------------------------------------- regras
  async listRules(ctx: AuthContext) {
    return (this.ok(await this.db.from("meeting_import_rules").select("*").eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).order("created_at")) as Row[]).map(toRule);
  }
  async saveRule(ctx: AuthContext, r: Omit<ImportRule, "id" | "workspaceId" | "userId"> & { id?: string }) {
    const row = { workspace_id: ctx.workspaceId, user_id: ctx.userId, name: r.name, enabled: r.enabled, mode: r.mode, keyword: r.keyword, project_id: r.projectId,
      organizer_emails: r.organizerEmails, recurring_only: r.recurringOnly, window_start: r.windowStart, window_end: r.windowEnd, updated_at: new Date().toISOString() };
    if (r.id) return toRule(this.ok(await this.db.from("meeting_import_rules").update(row).eq("id", r.id).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId).select().single()));
    return toRule(this.ok(await this.db.from("meeting_import_rules").insert(row).select().single()));
  }
  async deleteRule(ctx: AuthContext, id: string) {
    this.ok(await this.db.from("meeting_import_rules").delete().eq("id", id).eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId));
  }

  // ---------------------------------------------------------------- sync / webhooks / jobs / auditoria
  async startSyncRun(ctx: AuthContext, connectionId: string, kind: SyncRun["kind"]) {
    const r = this.ok(await this.db.from("integration_sync_runs").insert({ connection_id: connectionId, workspace_id: ctx.workspaceId, user_id: ctx.userId, kind }).select().single()) as Row;
    return { id: r.id, connectionId, workspaceId: ctx.workspaceId, userId: ctx.userId, kind, status: "running" as const, itemsSeen: 0, itemsUpserted: 0, startedAt: r.started_at, finishedAt: null, errors: [] };
  }
  async finishSyncRun(ctx: AuthContext, run: SyncRun) {
    this.ok(await this.db.from("integration_sync_runs").update({ status: run.status, items_seen: run.itemsSeen, items_upserted: run.itemsUpserted, finished_at: run.finishedAt })
      .eq("id", run.id).eq("workspace_id", ctx.workspaceId));
    if (run.errors.length) this.ok(await this.db.from("integration_sync_errors").insert(run.errors.map((e) => ({ sync_run_id: run.id, connection_id: run.connectionId,
      workspace_id: ctx.workspaceId, user_id: ctx.userId, code: e.code, message: e.message.slice(0, 1000), external_ref: e.externalRef }))));
  }
  async listSyncRuns(ctx: AuthContext, limit: number) {
    const rows = this.ok(await this.db.from("integration_sync_runs").select("*, integration_sync_errors(code, message, external_ref)").eq("workspace_id", ctx.workspaceId).eq("user_id", ctx.userId)
      .order("started_at", { ascending: false }).limit(limit)) as Row[];
    return rows.map((r) => ({ id: r.id, connectionId: r.connection_id, workspaceId: r.workspace_id, userId: r.user_id, kind: r.kind, status: r.status, itemsSeen: r.items_seen,
      itemsUpserted: r.items_upserted, startedAt: r.started_at, finishedAt: r.finished_at,
      errors: (r.integration_sync_errors ?? []).map((e: Row) => ({ code: e.code, message: e.message, externalRef: e.external_ref })) }));
  }
  async markNotificationSeen(key: string) {
    const r = await this.db.from("webhook_notifications_seen").insert({ dedupe_key: key });
    if (r.error && /duplicate|unique/i.test(r.error.message)) return false;
    if (r.error) throw new Error(`db: ${r.error.message}`);
    return true;
  }
  async findSubscription(ext: string) {
    const r = this.ok(await this.db.from("webhook_subscriptions").select("*").eq("external_subscription_id", ext).maybeSingle()) as Row | null;
    return r ? toSub(r) : null;
  }
  async saveSubscription(s: Omit<WebhookSubscription, "id"> & { id?: string }) {
    const row = { ...(s.id ? { id: s.id } : {}), connection_id: s.connectionId, workspace_id: s.workspaceId, user_id: s.userId, external_subscription_id: s.externalSubscriptionId,
      resource: s.resource, client_state_hash: s.clientStateHash, expires_at: s.expiresAt, status: s.status, updated_at: new Date().toISOString() };
    return toSub(this.ok(await this.db.from("webhook_subscriptions").upsert(row).select().single()));
  }
  async listSubscriptionsExpiringBefore(iso: string) {
    return (this.ok(await this.db.from("webhook_subscriptions").select("*").eq("status", "active").lt("expires_at", iso)) as Row[]).map(toSub);
  }
  async enqueueJob(j: Omit<Job, "id" | "status" | "attempts" | "lastError">) {
    const existing = this.ok(await this.db.from("meeting_processing_jobs").select("*").eq("idempotency_key", j.idempotencyKey).maybeSingle()) as Row | null;
    if (existing) return { job: toJob(existing), created: false };
    const r = await this.db.from("meeting_processing_jobs").insert({ workspace_id: j.workspaceId, user_id: j.userId, meeting_id: j.meetingId, kind: j.kind,
      idempotency_key: j.idempotencyKey, max_attempts: j.maxAttempts, run_after: j.runAfter, payload: j.payload }).select().single();
    if (r.error && /duplicate|unique/i.test(r.error.message)) {
      return { job: toJob(this.ok(await this.db.from("meeting_processing_jobs").select("*").eq("idempotency_key", j.idempotencyKey).single())), created: false };
    }
    return { job: toJob(this.ok(r)), created: true };
  }
  async claimJobs(now: string, limit: number) {
    const rows = this.ok(await this.db.from("meeting_processing_jobs").select("*").eq("status", "queued").lte("run_after", now).order("run_after").limit(limit)) as Row[];
    const claimed: Job[] = [];
    for (const r of rows) {
      // claim otimista: só quem muda de queued→running fica com o job
      const u = this.ok(await this.db.from("meeting_processing_jobs").update({ status: "running", attempts: r.attempts + 1, updated_at: new Date().toISOString() })
        .eq("id", r.id).eq("status", "queued").select()) as Row[];
      if (u[0]) claimed.push(toJob(u[0]));
    }
    return claimed;
  }
  async completeJob(id: string) { this.ok(await this.db.from("meeting_processing_jobs").update({ status: "succeeded", updated_at: new Date().toISOString() }).eq("id", id)); }
  async failJob(id: string, error: string, retryAt: string | null) {
    const r = this.ok(await this.db.from("meeting_processing_jobs").select("attempts,max_attempts").eq("id", id).single()) as Row;
    const retry = retryAt && r.attempts < r.max_attempts;
    this.ok(await this.db.from("meeting_processing_jobs").update({ status: retry ? "queued" : "dead", run_after: retry ? retryAt : undefined, last_error: error.slice(0, 1000), updated_at: new Date().toISOString() }).eq("id", id));
  }
  async audit(e: AuditEntry) {
    await this.db.from("audit_logs").insert({ workspace_id: e.workspaceId, user_id: e.userId, actor: e.actor, action: e.action, target_type: e.targetType ?? null,
      target_id: e.targetId ?? null, outcome: e.outcome, detail: e.detail ?? {} });
  }
  async resolveMcpKey(hash: string) {
    const r = this.ok(await this.db.from("mcp_api_keys").select("workspace_id,user_id").eq("key_hash", hash).is("revoked_at", null).maybeSingle()) as Row | null;
    if (!r) return null;
    const member = this.ok(await this.db.from("workspace_members").select("user_id").eq("workspace_id", r.workspace_id).eq("user_id", r.user_id).maybeSingle());
    return member ? { workspaceId: r.workspace_id as string, userId: r.user_id as string } : null;
  }
  async createMcpKey(ctx: AuthContext, hash: string, label: string) {
    this.ok(await this.db.from("mcp_api_keys").insert({ workspace_id: ctx.workspaceId, user_id: ctx.userId, key_hash: hash, label }));
  }
}

const esc = (s: string) => s.replace(/[%_,()]/g, " ");
const isoDateOrNull = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

function toConnection(r: Row): Connection {
  return { id: r.id, workspaceId: r.workspace_id, userId: r.user_id, provider: r.provider, msTenantId: r.ms_tenant_id, msUserId: r.ms_user_id,
    msUserPrincipalName: r.ms_user_principal_name, msDisplayName: r.ms_display_name, status: r.status, grantedScopes: r.granted_scopes ?? [],
    lastSyncAt: r.last_sync_at, lastError: r.last_error, syncMode: r.sync_mode };
}
function toProject(r: Row): Project {
  return { id: r.id, workspaceId: r.workspace_id, name: r.name, description: r.description, keywords: r.keywords ?? [], technologies: r.technologies ?? [] };
}
function toMeeting(r: Row, source?: Meeting["source"]): Meeting {
  return { id: r.id, workspaceId: r.workspace_id, userId: r.user_id, source: source ?? r.meeting_sources?.kind ?? "microsoft_teams", msTenantId: r.ms_tenant_id,
    externalEventId: r.external_event_id, externalOnlineMeetingId: r.external_online_meeting_id, joinWebUrl: r.join_web_url, title: r.title,
    startsAt: r.starts_at, endsAt: r.ends_at, organizerName: r.organizer_name, organizerEmail: r.organizer_email, userRole: r.user_role, isRecurring: r.is_recurring,
    participants: (r.meeting_participants ?? []).map((p: Row) => ({ displayName: p.display_name, email: p.email })),
    transcriptAvailability: r.transcript_availability, importStatus: r.import_status, processingStatus: r.processing_status,
    aiProcessingAuthorized: r.ai_processing_authorized, suggestedProjectId: r.suggested_project_id, lastSyncedAt: r.last_synced_at };
}
function toTranscript(r: Row): Transcript {
  return { id: r.id, meetingId: r.meeting_id, workspaceId: r.workspace_id, userId: r.user_id, externalTranscriptId: r.external_transcript_id, contentFormat: r.content_format,
    speakerAttributed: r.speaker_attributed, contentSha256: r.content_sha256, masked: r.masked, injectionFlags: r.injection_flags, importedAt: r.imported_at };
}
function toSegment(r: Row): Segment {
  return { id: r.id, transcriptId: r.transcript_id, meetingId: r.meeting_id, seq: r.seq, startMs: r.start_ms, endMs: r.end_ms, speaker: r.speaker, text: r.text,
    maskedText: r.masked_text, suspiciousInstruction: r.suspicious_instruction };
}
function toArtifact(r: Row): Artifact {
  return { id: r.id, meetingId: r.meeting_id, workspaceId: r.workspace_id, projectId: r.project_id, kind: r.kind, artifactKey: r.artifact_key, content: r.content,
    owner: r.owner, dueDate: r.due_date, confidence: Number(r.confidence), reviewStatus: r.review_status,
    evidence: (r.meeting_evidence ?? []).map((e: Row) => ({ segmentId: e.segment_id, quote: e.quote, startMs: e.start_ms, speaker: e.transcript_segments?.speaker ?? null })) };
}
function toChange(r: Row): ChangeEvent {
  return { id: r.id, workspaceId: r.workspace_id, projectId: r.project_id, changeType: r.change_type, artifactKind: r.artifact_kind, artifactKey: r.artifact_key,
    previousValue: r.previous_value, proposedValue: r.proposed_value, sourceMeetingId: r.source_meeting_id, previousMeetingId: r.previous_meeting_id,
    evidenceQuote: r.evidence_quote, evidenceStartMs: r.evidence_start_ms, identifiedAt: r.identified_at, approvalStatus: r.approval_status };
}
function toRule(r: Row): ImportRule {
  return { id: r.id, workspaceId: r.workspace_id, userId: r.user_id, name: r.name, enabled: r.enabled, mode: r.mode, keyword: r.keyword, projectId: r.project_id,
    organizerEmails: r.organizer_emails ?? [], recurringOnly: r.recurring_only, windowStart: r.window_start, windowEnd: r.window_end };
}
function toSub(r: Row): WebhookSubscription {
  return { id: r.id, connectionId: r.connection_id, workspaceId: r.workspace_id, userId: r.user_id, externalSubscriptionId: r.external_subscription_id,
    resource: r.resource, clientStateHash: r.client_state_hash, expiresAt: r.expires_at, status: r.status };
}
function toJob(r: Row): Job {
  return { id: r.id, workspaceId: r.workspace_id, userId: r.user_id, meetingId: r.meeting_id, kind: r.kind, idempotencyKey: r.idempotency_key, status: r.status,
    attempts: r.attempts, maxAttempts: r.max_attempts, runAfter: r.run_after, lastError: r.last_error, payload: r.payload ?? {} };
}
