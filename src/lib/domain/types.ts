// Tipos de domínio do Analytics OS — Connected Meetings.
// IDs internos são UUIDs; IDs do Microsoft Graph ficam em campos external*.

export type ConnectionStatus = "pending" | "connected" | "needs_reauth" | "revoked" | "error" | "disconnected";
export type SyncMode = "manual" | "semi_automatic" | "automatic";

export interface Connection {
  id: string;
  workspaceId: string;
  userId: string;
  provider: "microsoft";
  msTenantId: string | null;
  msUserId: string | null;
  msUserPrincipalName: string | null;
  msDisplayName: string | null;
  status: ConnectionStatus;
  grantedScopes: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  syncMode: SyncMode;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number; // epoch ms
  scopes: string[];
}

export type TranscriptAvailability =
  | "unknown" | "available" | "none" | "permission_required" | "disabled_by_admin" | "expired" | "not_online";
export type ImportStatus = "not_imported" | "pending" | "imported" | "failed" | "skipped";
export type ProcessingStatus = "idle" | "queued" | "processing" | "awaiting_review" | "reviewed" | "failed";

export interface Meeting {
  id: string;
  workspaceId: string;
  userId: string;
  source: "manual_upload" | "microsoft_teams";
  msTenantId: string | null;
  externalEventId: string | null;
  externalOnlineMeetingId: string | null;
  joinWebUrl: string | null;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  organizerName: string | null;
  organizerEmail: string | null;
  userRole: "organizer" | "attendee" | "unknown";
  isRecurring: boolean;
  participants: { displayName: string | null; email: string | null }[];
  transcriptAvailability: TranscriptAvailability;
  importStatus: ImportStatus;
  processingStatus: ProcessingStatus;
  aiProcessingAuthorized: boolean;
  suggestedProjectId: string | null;
  lastSyncedAt: string | null;
}

export interface Segment {
  id: string;
  transcriptId: string;
  meetingId: string;
  seq: number;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null; // nunca inventado
  text: string;
  maskedText: string;
  suspiciousInstruction: boolean;
}

export interface Transcript {
  id: string;
  meetingId: string;
  workspaceId: string;
  userId: string;
  externalTranscriptId: string | null;
  contentFormat: "text/vtt" | "application/vnd.microsoft.graph.transcript+text" | "text/plain";
  speakerAttributed: boolean;
  contentSha256: string;
  masked: boolean;
  injectionFlags: number;
  importedAt: string;
}

export type ArtifactKind =
  | "requirement" | "business_rule" | "decision" | "action_item" | "indicator" | "data_source" | "blocker" | "summary";

export interface Evidence {
  segmentId: string;
  quote: string;
  startMs: number | null;
  speaker: string | null;
}

export interface Artifact {
  id: string;
  meetingId: string;
  workspaceId: string;
  projectId: string | null;
  kind: ArtifactKind;
  artifactKey: string;
  content: string;
  owner: string | null;
  dueDate: string | null;
  confidence: number;
  reviewStatus: "pending" | "approved" | "edited" | "rejected";
  evidence: Evidence[];
}

export type ChangeType =
  | "new_requirement" | "changed_requirement" | "cancelled_requirement" | "scope_change"
  | "changed_business_rule" | "conflicting_decision" | "superseded_decision"
  | "resolved_action_item" | "new_blocker" | "new_indicator" | "data_source_change"
  | "owner_change" | "deadline_change";

export interface ChangeEvent {
  id: string;
  workspaceId: string;
  projectId: string;
  changeType: ChangeType;
  artifactKind: ArtifactKind;
  artifactKey: string;
  previousValue: string | null;
  proposedValue: string | null;
  sourceMeetingId: string;
  previousMeetingId: string | null;
  evidenceQuote: string | null;
  evidenceStartMs: number | null;
  identifiedAt: string;
  approvalStatus: "pending" | "approved" | "rejected";
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  keywords: string[];
  technologies: string[];
}

export interface ImportRule {
  id: string;
  workspaceId: string;
  userId: string;
  name: string;
  enabled: boolean;
  mode: "suggest" | "auto_import";
  keyword: string | null;
  projectId: string | null;
  organizerEmails: string[];
  recurringOnly: boolean;
  windowStart: string | null;
  windowEnd: string | null;
}

export interface AuditEntry {
  workspaceId: string | null;
  userId: string | null;
  actor: "user" | "mcp" | "system" | "webhook";
  action: string;
  targetType?: string;
  targetId?: string;
  outcome: "allowed" | "denied" | "error";
  detail?: Record<string, unknown>;
}

export interface SyncRun {
  id: string;
  connectionId: string;
  workspaceId: string;
  userId: string;
  kind: "initial" | "incremental" | "manual_import" | "reconciliation" | "webhook";
  status: "running" | "succeeded" | "partial" | "failed";
  itemsSeen: number;
  itemsUpserted: number;
  startedAt: string;
  finishedAt: string | null;
  errors: { code: string; message: string; externalRef: string | null }[];
}

/** Contexto autenticado: a única fonte aceita de identidade em serviços e ferramentas MCP. */
export interface AuthContext {
  userId: string;
  workspaceId: string;
}
