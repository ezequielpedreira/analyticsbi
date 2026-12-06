import type { AuthContext, Meeting, Segment, SyncRun } from "@/lib/domain/types";
import type { Store } from "@/lib/store/store";
import { sha256 } from "@/lib/security/crypto";
import { GraphError } from "@/lib/microsoft/graph-client";
import { availabilityFromError, type GraphEvent } from "@/lib/microsoft/teams-graph";
import { normalizeAndSegment, parseTranscript } from "@/lib/transcripts/parse";
import { classifyMeeting } from "@/lib/discovery/classify";
import { heuristicProvider, summarize, type ExtractionProvider } from "@/lib/discovery/extract";
import { compareArtifacts } from "@/lib/discovery/compare";
import { ConnectorService, NotConnectedError } from "./connector-service";

export const TRANSCRIPT_SCOPE = "OnlineMeetingTranscript.Read.All";

export class ConsentRequiredError extends Error {}

export interface MeetingServiceDeps {
  store: Store;
  connector: ConnectorService;
  extractor?: ExtractionProvider;
  allowExternalAi?: boolean; // configuração da organização (AI_EXTERNAL_PROVIDERS_ALLOWED)
  retentionDays?: number;
  now?: () => Date;
}

/**
 * Meeting Synchronization + Transcript Processing + Project Knowledge.
 * Independe de sessão de agente: chamado por rotas HTTP, jobs e pelo servidor MCP.
 */
export class MeetingService {
  constructor(private readonly d: MeetingServiceDeps) {}
  private now() { return (this.d.now ?? (() => new Date()))(); }
  private get store() { return this.d.store; }

  // ------------------------------------------------------------------ sync
  /** Sincronização do calendário (inicial ou incremental por janela). Só metadados; não baixa transcrições. */
  async syncCalendar(ctx: AuthContext, p: { start: string; end: string; maxPages?: number; kind?: SyncRun["kind"] }) {
    const conn = await this.d.connector.requireScope(ctx, "Calendars.Read");
    const run = await this.store.startSyncRun(ctx, conn.id, p.kind ?? "incremental");
    const graph = this.d.connector.graph(ctx);
    const projects = await this.store.listProjects(ctx);
    const history = await this.store.listCorrectedLinks(ctx);
    let cursor: string | undefined;
    let pages = 0;
    try {
      do {
        const page = await graph.calendarView({ start: p.start, end: p.end, pageSize: 50, cursor });
        for (const ev of page.events) {
          run.itemsSeen++;
          const joinUrl = ev.onlineMeeting?.joinUrl;
          if (!ev.isOnlineMeeting || !joinUrl || (ev.onlineMeetingProvider && ev.onlineMeetingProvider !== "teamsForBusiness")) continue;
          const meeting = await this.store.upsertMeeting(ctx, this.fromEvent(ctx, conn.msTenantId, ev, joinUrl));
          if (!meeting.suggestedProjectId && projects.length) {
            const c = classifyMeeting({ meeting, projects, history });
            if (c.suggestedProjectId) {
              await this.store.updateMeeting(ctx, meeting.id, { suggestedProjectId: c.suggestedProjectId });
              await this.store.linkMeetingProject(ctx, meeting.id, c.suggestedProjectId, "suggested", c.confidence, c.rationale.join(" | "));
            }
          }
          run.itemsUpserted++;
        }
        cursor = page.nextCursor ?? undefined;
        pages++;
      } while (cursor && pages < (p.maxPages ?? 10));
      run.status = cursor ? "partial" : "succeeded";
      await this.store.saveConnection({ ...conn, lastSyncAt: this.now().toISOString(), lastError: null });
    } catch (e) {
      run.status = run.itemsUpserted > 0 ? "partial" : "failed";
      run.errors.push(errorInfo(e));
      if (e instanceof NotConnectedError) throw e;
    } finally {
      run.finishedAt = this.now().toISOString();
      await this.store.finishSyncRun(ctx, run);
      await this.store.audit({ ...ctx, actor: "system", action: "meetings.sync_calendar", outcome: run.status === "failed" ? "error" : "allowed", detail: { seen: run.itemsSeen, upserted: run.itemsUpserted } });
    }
    return run;
  }

  private fromEvent(ctx: AuthContext, tenantId: string | null, ev: GraphEvent, joinUrl: string): Omit<Meeting, "id"> {
    return {
      workspaceId: ctx.workspaceId, userId: ctx.userId, source: "microsoft_teams", msTenantId: tenantId,
      externalEventId: ev.id, externalOnlineMeetingId: null, joinWebUrl: joinUrl,
      title: ev.subject?.trim() || "(sem título)",
      startsAt: toIsoUtc(ev.start), endsAt: toIsoUtc(ev.end),
      organizerName: ev.organizer?.emailAddress?.name ?? null, organizerEmail: ev.organizer?.emailAddress?.address?.toLowerCase() ?? null,
      userRole: ev.isOrganizer === true ? "organizer" : ev.isOrganizer === false ? "attendee" : "unknown",
      isRecurring: ev.type === "occurrence" || ev.type === "exception" || !!ev.seriesMasterId,
      participants: (ev.attendees ?? []).map((a) => ({ displayName: a.emailAddress?.name ?? null, email: a.emailAddress?.address?.toLowerCase() ?? null })),
      transcriptAvailability: "unknown", importStatus: "not_imported", processingStatus: "idle", aiProcessingAuthorized: false,
      suggestedProjectId: null, lastSyncedAt: this.now().toISOString(),
    };
  }

  /** Verifica disponibilidade real de transcrição (não presume que participar dá acesso). */
  async checkTranscriptAvailability(ctx: AuthContext, meetingId: string) {
    const meeting = await this.requireMeeting(ctx, meetingId);
    if (meeting.source !== "microsoft_teams" || !meeting.joinWebUrl) return meeting;
    const status = await this.d.connector.status(ctx);
    if (!status.canImportTranscripts) return this.store.updateMeeting(ctx, meetingId, { transcriptAvailability: "permission_required" });
    const graph = this.d.connector.graph(ctx);
    try {
      const onlineId = meeting.externalOnlineMeetingId ?? (await graph.resolveOnlineMeeting(meeting.joinWebUrl))?.id ?? null;
      if (!onlineId) return this.store.updateMeeting(ctx, meetingId, { transcriptAvailability: "not_online" });
      const list = await graph.listTranscripts(onlineId);
      return this.store.updateMeeting(ctx, meetingId, { externalOnlineMeetingId: onlineId, transcriptAvailability: list.length ? "available" : "none", lastSyncedAt: this.now().toISOString() });
    } catch (e) {
      if (e instanceof NotConnectedError) throw e;
      return this.store.updateMeeting(ctx, meetingId, { transcriptAvailability: availabilityFromError(e) });
    }
  }

  // ------------------------------------------------------------------ import
  /**
   * Importação manual AUTORIZADA (consent=true obrigatório). Revalida conexão e escopo a cada chamada.
   * Idempotente: mesma transcrição (hash) não é duplicada.
   */
  async importTeamsTranscript(ctx: AuthContext, meetingId: string, p: { consent: boolean; actor?: "user" | "mcp" | "system" }) {
    if (!p.consent) throw new ConsentRequiredError("Importação requer consentimento explícito do usuário");
    const meeting = await this.requireMeeting(ctx, meetingId);
    if (meeting.source !== "microsoft_teams" || !meeting.joinWebUrl) throw new Error("Reunião não é do Microsoft Teams");
    await this.d.connector.requireScope(ctx, TRANSCRIPT_SCOPE);
    const conn = await this.store.getConnection(ctx);
    const run = await this.store.startSyncRun(ctx, conn!.id, "manual_import");
    await this.store.updateMeeting(ctx, meetingId, { importStatus: "pending" });
    const graph = this.d.connector.graph(ctx);
    try {
      const onlineId = meeting.externalOnlineMeetingId ?? (await graph.resolveOnlineMeeting(meeting.joinWebUrl))?.id;
      if (!onlineId) throw new Error("onlineMeeting não encontrado para este evento");
      const list = await graph.listTranscripts(onlineId);
      run.itemsSeen = list.length;
      if (!list.length) {
        await this.store.updateMeeting(ctx, meetingId, { externalOnlineMeetingId: onlineId, transcriptAvailability: "none", importStatus: "skipped" });
        run.status = "succeeded";
        return { imported: 0, duplicates: 0 };
      }
      let imported = 0; let duplicates = 0;
      for (const t of list.sort((a, b) => a.createdDateTime.localeCompare(b.createdDateTime))) {
        const { content, format, speakerAttributed } = await graph.getTranscriptContent(onlineId, t.id);
        const r = await this.storeTranscript(ctx, meeting, { content, format, speakerAttributed, externalTranscriptId: t.id });
        if (r.duplicate) duplicates++; else imported++;
      }
      await this.store.updateMeeting(ctx, meetingId, { externalOnlineMeetingId: onlineId, transcriptAvailability: "available", importStatus: "imported", processingStatus: "idle" });
      run.itemsUpserted = imported;
      run.status = "succeeded";
      await this.store.audit({ ...ctx, actor: p.actor ?? "user", action: "meetings.import_transcript", targetType: "meeting", targetId: meetingId, outcome: "allowed", detail: { imported, duplicates } });
      return { imported, duplicates };
    } catch (e) {
      run.status = "failed";
      run.errors.push(errorInfo(e));
      const availability = e instanceof GraphError ? availabilityFromError(e) : meeting.transcriptAvailability;
      await this.store.updateMeeting(ctx, meetingId, { importStatus: "failed", transcriptAvailability: availability });
      await this.store.audit({ ...ctx, actor: p.actor ?? "user", action: "meetings.import_transcript", targetType: "meeting", targetId: meetingId, outcome: "error", detail: errorInfo(e) });
      throw e;
    } finally {
      run.finishedAt = this.now().toISOString();
      await this.store.finishSyncRun(ctx, run);
    }
  }

  /** Phase 1A preservada: upload manual de transcrição (VTT ou texto). */
  async uploadManualTranscript(ctx: AuthContext, p: { title: string; startsAt: string | null; content: string; filename: string; projectId?: string | null }) {
    const format = /\.vtt$/i.test(p.filename) || /^﻿?WEBVTT/.test(p.content) ? "text/vtt" as const : "text/plain" as const;
    const meeting = await this.store.upsertMeeting(ctx, {
      workspaceId: ctx.workspaceId, userId: ctx.userId, source: "manual_upload", msTenantId: null, externalEventId: null,
      externalOnlineMeetingId: null, joinWebUrl: null, title: p.title, startsAt: p.startsAt, endsAt: null, organizerName: null,
      organizerEmail: null, userRole: "unknown", isRecurring: false, participants: [], transcriptAvailability: "available",
      importStatus: "imported", processingStatus: "idle", aiProcessingAuthorized: false, suggestedProjectId: p.projectId ?? null, lastSyncedAt: null,
    });
    await this.storeTranscript(ctx, meeting, { content: p.content, format, speakerAttributed: format === "text/vtt", externalTranscriptId: null });
    if (p.projectId) await this.store.linkMeetingProject(ctx, meeting.id, p.projectId, "confirmed", 1, "Associado manualmente no upload");
    await this.store.audit({ ...ctx, actor: "user", action: "meetings.manual_upload", targetType: "meeting", targetId: meeting.id, outcome: "allowed" });
    return meeting;
  }

  private async storeTranscript(ctx: AuthContext, meeting: Meeting, t: { content: string; format: "text/vtt" | "application/vnd.microsoft.graph.transcript+text" | "text/plain"; speakerAttributed: boolean; externalTranscriptId: string | null }) {
    const hash = sha256(t.content);
    const dup = await this.store.findTranscriptByHash(ctx, meeting.id, hash);
    if (dup) return { duplicate: true, transcript: dup };
    const segs = normalizeAndSegment(parseTranscript(t.content, t.format));
    const transcript = await this.store.saveTranscript(ctx, {
      meetingId: meeting.id, workspaceId: ctx.workspaceId, userId: ctx.userId, externalTranscriptId: t.externalTranscriptId,
      contentFormat: t.format, speakerAttributed: t.speakerAttributed && segs.some((s) => s.speaker), contentSha256: hash, masked: true,
      injectionFlags: segs.filter((s) => s.suspiciousInstruction).length, importedAt: this.now().toISOString(),
    }, t.content, segs.map((s) => ({ ...s, meetingId: meeting.id })));
    return { duplicate: false, transcript };
  }

  // ------------------------------------------------------------------ processing
  /** O usuário revisa a transcrição e só então autoriza o processamento (Discovery). */
  async authorizeProcessing(ctx: AuthContext, meetingId: string) {
    const m = await this.requireMeeting(ctx, meetingId);
    if (m.importStatus !== "imported") throw new Error("Importe a transcrição antes de autorizar o processamento");
    await this.store.audit({ ...ctx, actor: "user", action: "meetings.authorize_processing", targetType: "meeting", targetId: meetingId, outcome: "allowed" });
    return this.store.updateMeeting(ctx, meetingId, { aiProcessingAuthorized: true, processingStatus: "queued" });
  }

  async processMeeting(ctx: AuthContext, meetingId: string) {
    const meeting = await this.requireMeeting(ctx, meetingId);
    if (!meeting.aiProcessingAuthorized) throw new ConsentRequiredError("Processamento não autorizado pelo usuário");
    const extractor = this.d.extractor ?? heuristicProvider;
    if (extractor.external && !this.d.allowExternalAi) throw new Error("Provedor de IA externo não autorizado pela organização");
    await this.store.updateMeeting(ctx, meetingId, { processingStatus: "processing" });
    try {
      const segments = await this.store.getSegments(ctx, meetingId);
      const projects = await this.store.listProjects(ctx);
      const classification = classifyMeeting({ meeting, transcriptText: segments.map((s) => s.maskedText).join(" "), projects, history: await this.store.listCorrectedLinks(ctx) });
      const projectId = await this.confirmedProject(ctx, meetingId) ?? null;
      if (!projectId && classification.suggestedProjectId) {
        await this.store.linkMeetingProject(ctx, meetingId, classification.suggestedProjectId, "suggested", classification.confidence, classification.rationale.join(" | "));
      }
      const drafts = await extractor.extract(segments);
      const all = [...drafts, ...(drafts.length ? [{ kind: "summary" as const, artifactKey: "summary:reuniao", content: summarize(drafts), owner: null, dueDate: null, confidence: 1, evidence: [] }] : [])];
      const saved = await this.store.saveArtifacts(ctx, all.map((a) => ({ ...a, meetingId, workspaceId: ctx.workspaceId, projectId, reviewStatus: "pending" as const })));
      let changes = 0;
      if (projectId) changes = (await this.recomputeChanges(ctx, projectId, meetingId)).length;
      await this.store.updateMeeting(ctx, meetingId, { processingStatus: "awaiting_review", suggestedProjectId: projectId ?? classification.suggestedProjectId });
      await this.store.audit({ ...ctx, actor: "system", action: "meetings.process", targetType: "meeting", targetId: meetingId, outcome: "allowed", detail: { artifacts: saved.length, changes, extractor: extractor.id } });
      return { artifacts: saved, classification, changes };
    } catch (e) {
      await this.store.updateMeeting(ctx, meetingId, { processingStatus: "failed" });
      throw e;
    }
  }

  private async confirmedProject(ctx: AuthContext, meetingId: string) {
    for (const p of await this.store.listProjects(ctx)) {
      if ((await this.store.listProjectMeetings(ctx, p.id)).some((m) => m.id === meetingId)) return p.id;
    }
    return null;
  }

  /** Confirmação manual do projeto (também alimenta o aprendizado por correções). */
  async setMeetingProject(ctx: AuthContext, meetingId: string, projectId: string, decision: "confirmed" | "rejected") {
    await this.requireMeeting(ctx, meetingId);
    await this.store.linkMeetingProject(ctx, meetingId, projectId, decision, null, decision === "confirmed" ? "Confirmado pelo usuário" : "Rejeitado pelo usuário");
    if (decision === "confirmed") {
      await this.store.updateMeeting(ctx, meetingId, { suggestedProjectId: projectId });
      const arts = await this.store.listArtifacts(ctx, { meetingId });
      if (arts.length) await this.recomputeChanges(ctx, projectId, meetingId);
    }
    await this.store.audit({ ...ctx, actor: "user", action: `meetings.project_${decision}`, targetType: "meeting", targetId: meetingId, outcome: "allowed", detail: { projectId } });
  }

  private async recomputeChanges(ctx: AuthContext, projectId: string, meetingId: string) {
    const meetings = await this.store.listProjectMeetings(ctx, projectId);
    const current = meetings.find((m) => m.id === meetingId);
    const earlier = meetings.filter((m) => m.id !== meetingId && (m.startsAt ?? "") <= (current?.startsAt ?? "9999"));
    const previous = (await Promise.all(earlier.map((m) => this.store.listArtifacts(ctx, { meetingId: m.id })))).flat();
    const curArts = (await this.store.listArtifacts(ctx, { meetingId })).filter((a) => a.kind !== "summary");
    if (!previous.length) return [];
    const drafts = compareArtifacts({ projectId, newMeetingId: meetingId, previous, current: curArts });
    const existing = await this.store.listChangeEvents(ctx, projectId);
    const fresh = drafts.filter((d) => !existing.some((e) => e.sourceMeetingId === d.sourceMeetingId && e.artifactKey === d.artifactKey && e.changeType === d.changeType));
    return this.store.saveChangeEvents(ctx, fresh.map((d) => ({ ...d, workspaceId: ctx.workspaceId, approvalStatus: "pending" as const, identifiedAt: this.now().toISOString() })));
  }

  async reviewArtifact(ctx: AuthContext, artifactId: string, action: { status: "approved" | "rejected" } | { status: "edited"; content: string; owner?: string | null; dueDate?: string | null }) {
    const patch = action.status === "edited" ? { reviewStatus: "edited" as const, content: action.content, owner: action.owner, dueDate: action.dueDate } : { reviewStatus: action.status };
    const a = await this.store.updateArtifact(ctx, artifactId, patch);
    await this.store.audit({ ...ctx, actor: "user", action: `artifact.${action.status}`, targetType: "artifact", targetId: artifactId, outcome: "allowed" });
    return a;
  }

  async deleteTranscripts(ctx: AuthContext, meetingId: string) {
    await this.requireMeeting(ctx, meetingId);
    await this.store.deleteMeetingContent(ctx, meetingId);
    await this.store.audit({ ...ctx, actor: "user", action: "meetings.delete_content", targetType: "meeting", targetId: meetingId, outcome: "allowed" });
  }

  // ------------------------------------------------------------------ leitura
  async requireMeeting(ctx: AuthContext, id: string) {
    const m = await this.store.getMeeting(ctx, id);
    if (!m) throw new Error("Reunião não encontrada ou sem acesso");
    return m;
  }

  async meetingDetail(ctx: AuthContext, id: string) {
    const meeting = await this.requireMeeting(ctx, id);
    const [segments, artifacts, transcripts] = await Promise.all([
      this.store.getSegments(ctx, id), this.store.listArtifacts(ctx, { meetingId: id }), this.store.listTranscripts(ctx, id),
    ]);
    return { meeting, segments, artifacts, transcripts };
  }

  /** Timeline do projeto: reuniões confirmadas + artefatos + mudanças, em ordem cronológica. */
  async projectTimeline(ctx: AuthContext, projectId: string) {
    const meetings = await this.store.listProjectMeetings(ctx, projectId);
    const changes = await this.store.listChangeEvents(ctx, projectId);
    const entries = await Promise.all(meetings.map(async (m) => ({ meeting: m, artifacts: await this.store.listArtifacts(ctx, { meetingId: m.id }) })));
    return { entries, changes };
  }
}

export function segmentRef(s: Pick<Segment, "meetingId" | "seq" | "startMs">) {
  return `meeting:${s.meetingId}#seg-${s.seq}${s.startMs !== null ? `@${s.startMs}ms` : ""}`;
}

function toIsoUtc(t: { dateTime: string; timeZone: string } | undefined): string | null {
  if (!t?.dateTime) return null;
  // Graph retorna UTC quando não se envia Prefer: outlook.timezone
  return t.timeZone === "UTC" || !t.timeZone ? new Date(`${t.dateTime.replace(/Z?$/, "")}Z`).toISOString() : new Date(t.dateTime).toISOString();
}

function errorInfo(e: unknown) {
  if (e instanceof GraphError) return { code: e.innerCode ?? e.code, message: e.message, externalRef: null };
  return { code: (e as Error).name || "Error", message: (e as Error).message ?? String(e), externalRef: null };
}
