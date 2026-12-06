import { GraphClient, GraphError } from "./graph-client";
import type { TranscriptAvailability } from "@/lib/domain/types";

/** Operações do Microsoft Graph usadas pelo Teams Connector (somente endpoints v1.0). */

export interface GraphEvent {
  id: string;
  subject: string | null;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  isOnlineMeeting?: boolean;
  onlineMeetingProvider?: string;
  onlineMeeting?: { joinUrl?: string } | null;
  organizer?: { emailAddress?: { name?: string; address?: string } };
  attendees?: { emailAddress?: { name?: string; address?: string }; type?: string }[];
  isOrganizer?: boolean;
  type?: string; // singleInstance | occurrence | exception | seriesMaster
  seriesMasterId?: string | null;
}

export interface GraphTranscriptMeta {
  id: string;
  meetingId: string;
  createdDateTime: string;
  endDateTime?: string;
  meetingOrganizer?: { user?: { id?: string } };
}

const EVENT_SELECT = "id,subject,start,end,isOnlineMeeting,onlineMeetingProvider,onlineMeeting,organizer,attendees,isOrganizer,type,seriesMasterId";

export class TeamsGraph {
  constructor(private readonly g: GraphClient) {}

  me() {
    return this.g.json<{ id: string; displayName: string; userPrincipalName: string; mail: string | null }>("/me?$select=id,displayName,userPrincipalName,mail");
  }

  /** Eventos do calendário (expande recorrências). Retorna página + cursor (nextLink). */
  async calendarView(p: { start: string; end: string; pageSize: number; cursor?: string }) {
    const path = p.cursor ?? `/me/calendarView?startDateTime=${encodeURIComponent(p.start)}&endDateTime=${encodeURIComponent(p.end)}&$select=${EVENT_SELECT}&$orderby=start/dateTime desc&$top=${p.pageSize}`;
    if (p.cursor && !p.cursor.startsWith("https://graph.microsoft.com/v1.0/me/calendarView")) throw new Error("invalid_cursor");
    const res = await this.g.json<{ value: GraphEvent[]; "@odata.nextLink"?: string }>(path);
    return { events: res.value, nextCursor: res["@odata.nextLink"] ?? null };
  }

  /** Resolve o onlineMeeting pelo joinWebUrl (aceita organizador e convidado). */
  async resolveOnlineMeeting(joinWebUrl: string): Promise<{ id: string } | null> {
    const filter = encodeURIComponent(`JoinWebUrl eq '${joinWebUrl.replace(/'/g, "''")}'`);
    const res = await this.g.json<{ value: { id: string }[] }>(`/me/onlineMeetings?$filter=${filter}`);
    return res.value[0] ?? null;
  }

  async listTranscripts(onlineMeetingId: string): Promise<GraphTranscriptMeta[]> {
    const res = await this.g.json<{ value: GraphTranscriptMeta[] }>(`/me/onlineMeetings/${encodeURIComponent(onlineMeetingId)}/transcripts`);
    return res.value;
  }

  /**
   * Baixa conteúdo. Tenta VTT (com falantes); se o tenant desativou atribuição de falante
   * (403 SpeakerAttributionNotAllowed), recua para o formato sem falantes.
   */
  async getTranscriptContent(onlineMeetingId: string, transcriptId: string) {
    const base = `/me/onlineMeetings/${encodeURIComponent(onlineMeetingId)}/transcripts/${encodeURIComponent(transcriptId)}/content`;
    try {
      const content = await this.g.text(`${base}?$format=text/vtt`, "text/vtt");
      return { content, format: "text/vtt" as const, speakerAttributed: true };
    } catch (e) {
      if (e instanceof GraphError && e.status === 403 && e.innerCode === "SpeakerAttributionNotAllowed") {
        const fmt = "application/vnd.microsoft.graph.transcript+text" as const;
        return { content: await this.g.text(base, fmt), format: fmt, speakerAttributed: false };
      }
      throw e;
    }
  }
}

/** Traduz erros do Graph para o status de disponibilidade exibido no Inbox. */
export function availabilityFromError(e: unknown): TranscriptAvailability {
  if (!(e instanceof GraphError)) return "unknown";
  if (e.innerCode === "GraphAccessToTranscriptsDisabled") return "disabled_by_admin";
  if (e.status === 403 || e.status === 401) return "permission_required";
  if (e.status === 404) return "none";
  if (e.status === 410) return "expired";
  return "unknown";
}
