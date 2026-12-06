/**
 * Matriz de permissões verificada na documentação oficial da Microsoft (consulta em 2026-12-06).
 * Fonte única usada pela UI (Integration Permissions) e pelos docs.
 */
export type PermissionType = "delegated" | "application" | "rsc";

export interface MatrixRow {
  feature: string;
  endpoint: string;
  apiVersion: "v1.0" | "beta";
  permission: string;
  permissionType: PermissionType;
  adminConsent: boolean | "tenant_policy";
  limitations: string;
  meetingTypes: string;
  licensing: string;
  phase: "1B" | "1C" | "2B" | "futuro";
  usedByMvp: boolean;
}

export const PERMISSIONS_MATRIX: MatrixRow[] = [
  {
    feature: "Identificar usuário, tenant e organização",
    endpoint: "GET /me + id_token (tid, oid)",
    apiVersion: "v1.0", permission: "User.Read (+ openid, profile)", permissionType: "delegated", adminConsent: false,
    limitations: "Somente contas corporativas/escolares (tenant 'organizations').", meetingTypes: "—", licensing: "—",
    phase: "1B", usedByMvp: true,
  },
  {
    feature: "Manter sessão sem novo login (refresh token)",
    endpoint: "POST /oauth2/v2.0/token (grant_type=refresh_token)",
    apiVersion: "v1.0", permission: "offline_access", permissionType: "delegated", adminConsent: false,
    limitations: "Refresh token pode ser revogado pelo usuário/admin ou por política de acesso condicional.", meetingTypes: "—", licensing: "—",
    phase: "1B", usedByMvp: true,
  },
  {
    feature: "Listar reuniões do calendário (Meeting Inbox)",
    endpoint: "GET /me/calendarView?startDateTime&endDateTime",
    apiVersion: "v1.0", permission: "Calendars.Read", permissionType: "delegated", adminConsent: false,
    limitations: "Retorna eventos onde o usuário é organizador ou convidado. isOnlineMeeting/onlineMeeting.joinUrl identificam reuniões Teams.",
    meetingTypes: "Eventos de calendário (inclui recorrentes expandidos)", licensing: "Caixa de correio Exchange Online",
    phase: "1B", usedByMvp: true,
  },
  {
    feature: "Resolver o onlineMeeting a partir do evento",
    endpoint: "GET /me/onlineMeetings?$filter=JoinWebUrl eq '{joinWebUrl}'",
    apiVersion: "v1.0", permission: "OnlineMeetings.Read", permissionType: "delegated", adminConsent: false,
    limitations: "Aceita token do organizador e do convidado. joinWebUrl deve ser URL-encoded.",
    meetingTypes: "Reuniões Teams agendadas", licensing: "—",
    phase: "1B", usedByMvp: true,
  },
  {
    feature: "Listar transcrições de uma reunião",
    endpoint: "GET /me/onlineMeetings/{id}/transcripts",
    apiVersion: "v1.0", permission: "OnlineMeetingTranscript.Read.All", permissionType: "delegated", adminConsent: true,
    limitations: "Exige consentimento de administrador. Só funciona se a reunião não expirou. 403 GraphAccessToTranscriptsDisabled se o admin bloquear o acesso via Graph. Participar não garante acesso.",
    meetingTypes: "Todos exceto live events; não suporta reuniões criadas via API sem evento de calendário", licensing: "Não medido desde 25/08/2025",
    phase: "1B", usedByMvp: true,
  },
  {
    feature: "Baixar conteúdo da transcrição",
    endpoint: "GET /me/onlineMeetings/{id}/transcripts/{tid}/content?$format=text/vtt",
    apiVersion: "v1.0", permission: "OnlineMeetingTranscript.Read.All", permissionType: "delegated", adminConsent: true,
    limitations: "Disponível a usuários do convite. Se atribuição de falante estiver desativada: 403 SpeakerAttributionNotAllowed → usar Accept: application/vnd.microsoft.graph.transcript+text (sem falantes). DOCX descontinuado.",
    meetingTypes: "Todos exceto live events", licensing: "Não medido",
    phase: "1B", usedByMvp: true,
  },
  {
    feature: "Webhook por reunião (nova transcrição)",
    endpoint: "POST /subscriptions resource=communications/onlineMeetings/{id}/transcripts",
    apiVersion: "v1.0", permission: "OnlineMeetingTranscript.Read.All", permissionType: "delegated", adminConsent: true,
    limitations: "Sem reuniões de canal privado. Expiração > 1h exige lifecycleNotificationUrl. Sem includeResourceData não precisa de certificado.",
    meetingTypes: "Reuniões agendadas", licensing: "—",
    phase: "2B", usedByMvp: false,
  },
  {
    feature: "Webhook de todas as transcrições onde o usuário organiza",
    endpoint: "POST /subscriptions resource=users/{userId}/onlineMeetings/getAllTranscripts",
    apiVersion: "v1.0", permission: "OnlineMeetingTranscript.Read.All", permissionType: "delegated", adminConsent: true,
    limitations: "Só notifica se a subscription existir ANTES da transcrição iniciar. Só reuniões organizadas pelo usuário. Sem canal privado.",
    meetingTypes: "Reuniões agendadas organizadas pelo usuário", licensing: "—",
    phase: "2B", usedByMvp: false,
  },
  {
    feature: "Sincronização em lote (todas transcrições do organizador, delta)",
    endpoint: "GET /users/{id}/onlineMeetings/getAllTranscripts(meetingOrganizerUserId=...)",
    apiVersion: "v1.0", permission: "OnlineMeetingTranscript.Read.All", permissionType: "application", adminConsent: "tenant_policy",
    limitations: "SEM suporte delegado. Só reuniões agendadas do organizador; sem canal. Tokens de paginação podem reiniciar e gerar duplicatas.",
    meetingTypes: "Reuniões agendadas (organizador)", licensing: "—",
    phase: "futuro", usedByMvp: false,
  },
  {
    feature: "Acesso por reunião via Resource-Specific Consent",
    endpoint: "GET /users/{id}/onlineMeetings/{id}/transcripts (app instalado no chat da reunião)",
    apiVersion: "v1.0", permission: "OnlineMeetingTranscript.Read.Chat", permissionType: "rsc", adminConsent: false,
    limitations: "Requer app Teams instalado no chat da reunião. Só reuniões agendadas de chat privado, não de canal.",
    meetingTypes: "Reuniões agendadas de chat privado", licensing: "—",
    phase: "futuro", usedByMvp: false,
  },
];

/** Escopos solicitados por etapa — menor privilégio, consentimento incremental. */
export const SCOPES = {
  base: ["openid", "profile", "offline_access", "User.Read", "Calendars.Read", "OnlineMeetings.Read"],
  transcripts: ["OnlineMeetingTranscript.Read.All"],
} as const;

export const ADMIN_CONSENT_SCOPES = new Set<string>(["OnlineMeetingTranscript.Read.All"]);

export function hasScope(granted: string[], scope: string): boolean {
  const g = granted.map((s) => s.toLowerCase().replace("https://graph.microsoft.com/", ""));
  return g.includes(scope.toLowerCase());
}
