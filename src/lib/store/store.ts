import type {
  Artifact, AuditEntry, AuthContext, ChangeEvent, Connection, ImportRule, Meeting, Project, Segment, SyncRun, TokenSet, Transcript,
} from "@/lib/domain/types";

export interface MeetingFilter {
  from?: string;
  to?: string;
  projectId?: string;
  organizer?: string;
  keyword?: string;
  transcript?: "with" | "without";
  importStatus?: Meeting["importStatus"];
  onlyErrors?: boolean;
  onlyNoPermission?: boolean;
  limit?: number;
  cursor?: string; // offset opaco
}

export interface WebhookSubscription {
  id: string;
  connectionId: string;
  workspaceId: string;
  userId: string;
  externalSubscriptionId: string;
  resource: string;
  clientStateHash: string;
  expiresAt: string;
  status: "active" | "expired" | "removed" | "reauthorization_required";
}

export interface Job {
  id: string;
  workspaceId: string;
  userId: string;
  meetingId: string | null;
  kind: "import_transcript" | "process_transcript" | "sync_calendar" | "renew_subscription" | "reconcile";
  idempotencyKey: string;
  status: "queued" | "running" | "succeeded" | "failed" | "dead";
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  lastError: string | null;
  payload: Record<string, unknown>;
}

/**
 * Persistência do módulo. Toda leitura é escopada por AuthContext (usuário + workspace):
 * nenhuma implementação pode retornar dados de outro usuário/workspace.
 */
export interface Store {
  // conexões e tokens (tokens já chegam criptografados pelo TokenVault)
  getConnection(ctx: AuthContext): Promise<Connection | null>;
  saveConnection(conn: Connection): Promise<Connection>;
  saveEncryptedTokens(connectionId: string, cipher: string, expiresAt: number): Promise<void>;
  getEncryptedTokens(connectionId: string): Promise<{ cipher: string; expiresAt: number } | null>;
  deleteTokens(connectionId: string): Promise<void>;
  saveOAuthState(s: { state: string; workspaceId: string; userId: string; verifierCipher: string; scopes: string[]; expiresAt: number }): Promise<void>;
  consumeOAuthState(state: string): Promise<{ workspaceId: string; userId: string; verifierCipher: string; scopes: string[]; expiresAt: number } | null>;

  // projetos
  listProjects(ctx: AuthContext): Promise<Project[]>;
  saveProject(ctx: AuthContext, p: Omit<Project, "id" | "workspaceId"> & { id?: string }): Promise<Project>;

  // reuniões
  upsertMeeting(ctx: AuthContext, m: Omit<Meeting, "id"> & { id?: string }): Promise<Meeting>;
  getMeeting(ctx: AuthContext, id: string): Promise<Meeting | null>;
  findMeetingByExternal(ctx: AuthContext, externalOnlineMeetingId: string): Promise<Meeting | null>;
  listMeetings(ctx: AuthContext, f?: MeetingFilter): Promise<{ items: Meeting[]; nextCursor: string | null }>;
  updateMeeting(ctx: AuthContext, id: string, patch: Partial<Meeting>): Promise<Meeting>;
  deleteMeetingContent(ctx: AuthContext, meetingId: string): Promise<void>;

  // transcrições
  findTranscriptByHash(ctx: AuthContext, meetingId: string, sha256: string): Promise<Transcript | null>;
  saveTranscript(ctx: AuthContext, t: Omit<Transcript, "id">, rawContent: string, segments: Omit<Segment, "id" | "transcriptId">[]): Promise<Transcript>;
  listTranscripts(ctx: AuthContext, meetingId: string): Promise<Transcript[]>;
  getSegments(ctx: AuthContext, meetingId: string): Promise<Segment[]>;
  searchSegments(ctx: AuthContext, query: string, limit: number, projectId?: string): Promise<(Segment & { meetingTitle: string })[]>;

  // artefatos, vínculos e mudanças
  saveArtifacts(ctx: AuthContext, artifacts: Omit<Artifact, "id">[]): Promise<Artifact[]>;
  listArtifacts(ctx: AuthContext, q: { meetingId?: string; projectId?: string; kind?: Artifact["kind"] }): Promise<Artifact[]>;
  updateArtifact(ctx: AuthContext, id: string, patch: Partial<Pick<Artifact, "content" | "owner" | "dueDate" | "reviewStatus">>): Promise<Artifact>;
  linkMeetingProject(ctx: AuthContext, meetingId: string, projectId: string, status: "suggested" | "confirmed" | "rejected", confidence: number | null, rationale: string | null): Promise<void>;
  listProjectMeetings(ctx: AuthContext, projectId: string): Promise<Meeting[]>;
  listCorrectedLinks(ctx: AuthContext): Promise<{ meetingTitle: string; projectId: string; status: "confirmed" | "rejected" }[]>;
  saveChangeEvents(ctx: AuthContext, events: Omit<ChangeEvent, "id">[]): Promise<ChangeEvent[]>;
  listChangeEvents(ctx: AuthContext, projectId: string): Promise<ChangeEvent[]>;
  setChangeApproval(ctx: AuthContext, id: string, status: "approved" | "rejected"): Promise<void>;

  // regras
  listRules(ctx: AuthContext): Promise<ImportRule[]>;
  saveRule(ctx: AuthContext, r: Omit<ImportRule, "id" | "workspaceId" | "userId"> & { id?: string }): Promise<ImportRule>;
  deleteRule(ctx: AuthContext, id: string): Promise<void>;

  // sync, webhooks, jobs, auditoria
  startSyncRun(ctx: AuthContext, connectionId: string, kind: SyncRun["kind"]): Promise<SyncRun>;
  finishSyncRun(ctx: AuthContext, run: SyncRun): Promise<void>;
  listSyncRuns(ctx: AuthContext, limit: number): Promise<SyncRun[]>;
  markNotificationSeen(dedupeKey: string): Promise<boolean>; // true = primeira vez
  findSubscription(externalSubscriptionId: string): Promise<WebhookSubscription | null>;
  saveSubscription(s: Omit<WebhookSubscription, "id"> & { id?: string }): Promise<WebhookSubscription>;
  listSubscriptionsExpiringBefore(iso: string): Promise<WebhookSubscription[]>;
  enqueueJob(j: Omit<Job, "id" | "status" | "attempts" | "lastError">): Promise<{ job: Job; created: boolean }>;
  claimJobs(now: string, limit: number): Promise<Job[]>;
  completeJob(id: string): Promise<void>;
  failJob(id: string, error: string, retryAt: string | null): Promise<void>;
  audit(e: AuditEntry): Promise<void>;
  resolveMcpKey(keyHash: string): Promise<AuthContext | null>;
  createMcpKey(ctx: AuthContext, keyHash: string, label: string): Promise<void>;
}
