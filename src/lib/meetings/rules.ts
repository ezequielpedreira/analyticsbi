import type { AuthContext, ImportRule, Meeting } from "@/lib/domain/types";
import type { Store } from "@/lib/store/store";
import { stripAccents } from "@/lib/discovery/text";
import type { MeetingService } from "./meeting-service";

/** Avalia se uma reunião atende a uma regra explícita do usuário. */
export function ruleMatches(rule: ImportRule, m: Meeting): boolean {
  if (!rule.enabled) return false;
  const norm = (s: string) => stripAccents(s.toLowerCase());
  if (rule.keyword && !norm(m.title).includes(norm(rule.keyword))) return false;
  if (rule.projectId && m.suggestedProjectId !== rule.projectId) return false;
  if (rule.organizerEmails.length && !rule.organizerEmails.map((e) => e.toLowerCase()).includes(m.organizerEmail ?? "")) return false;
  if (rule.recurringOnly && !m.isRecurring) return false;
  if (rule.windowStart && (!m.startsAt || m.startsAt < rule.windowStart)) return false;
  if (rule.windowEnd && (!m.startsAt || m.startsAt > rule.windowEnd)) return false;
  // regra sem nenhum critério nunca casa: impede importação indiscriminada
  return Boolean(rule.keyword || rule.projectId || rule.organizerEmails.length || rule.recurringOnly || rule.windowStart || rule.windowEnd);
}

/**
 * Modos progressivos:
 * - manual: nada automático;
 * - semi_automatic: regras em modo "suggest" só marcam sugestões;
 * - automatic: regras "auto_import" importam — revalidando permissões em cada importação.
 */
export async function applyRules(ctx: AuthContext, store: Store, service: MeetingService) {
  const conn = await store.getConnection(ctx);
  if (!conn || conn.status !== "connected" || conn.syncMode === "manual") return { suggested: [], imported: [], skipped: [] as string[] };
  const rules = (await store.listRules(ctx)).filter((r) => r.enabled);
  const { items } = await store.listMeetings(ctx, { importStatus: "not_imported", limit: 500 });
  const suggested: string[] = []; const imported: string[] = []; const skipped: string[] = [];
  for (const m of items) {
    const rule = rules.find((r) => ruleMatches(r, m));
    if (!rule) continue;
    if (rule.mode === "auto_import" && conn.syncMode === "automatic") {
      try {
        const checked = await service.checkTranscriptAvailability(ctx, m.id); // revalida permissão e existência
        if (checked.transcriptAvailability !== "available") { skipped.push(m.id); continue; }
        await service.importTeamsTranscript(ctx, m.id, { consent: true, actor: "system" }); // consentimento = regra explícita do usuário
        imported.push(m.id);
      } catch { skipped.push(m.id); }
    } else suggested.push(m.id);
  }
  await store.audit({ ...ctx, actor: "system", action: "meetings.apply_rules", outcome: "allowed", detail: { suggested: suggested.length, imported: imported.length, skipped: skipped.length } });
  return { suggested, imported, skipped };
}
