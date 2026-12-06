import type { Meeting } from "@/lib/domain/types";

export type SP = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const ok = one(sp.ok); const err = one(sp.error);
  if (!ok && !err) return null;
  return <div className={`flash ${err ? "error" : "ok"}`}>{err ?? ok}{one(sp.detail) ? ` — ${one(sp.detail)}` : ""}</div>;
}

const tone: Record<string, string> = {
  available: "ok", imported: "ok", connected: "ok", succeeded: "ok", approved: "ok", reviewed: "ok", confirmed: "ok",
  permission_required: "warn", pending: "warn", awaiting_review: "warn", partial: "warn", needs_reauth: "warn", suggested: "warn", queued: "warn", running: "warn",
  failed: "danger", disabled_by_admin: "danger", error: "danger", revoked: "danger", rejected: "danger", expired: "danger",
};
const label: Record<string, string> = {
  unknown: "não verificado", available: "transcrição disponível", none: "sem transcrição", permission_required: "sem permissão",
  disabled_by_admin: "bloqueado pelo admin", expired: "reunião expirada", not_online: "não encontrado no Teams",
  not_imported: "não importada", imported: "importada", skipped: "ignorada", idle: "—", awaiting_review: "aguardando revisão",
  pending: "pendente", approved: "aprovado", rejected: "rejeitado", edited: "editado", active: "ativa", paused: "pausada",
};
export function Badge({ v }: { v: string }) {
  return <span className={`badge ${tone[v] ?? ""}`}>{label[v] ?? v.replace(/_/g, " ")}</span>;
}

export const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }) : "—");
export const duration = (m: Pick<Meeting, "startsAt" | "endsAt">) =>
  m.startsAt && m.endsAt ? `${Math.round((+new Date(m.endsAt) - +new Date(m.startsAt)) / 60000)} min` : "—";

export function NotConfigured({ what }: { what: string }) {
  return <div className="card"><h2>{what} não configurado</h2><p className="muted">Defina as variáveis em <span className="mono">.env.local</span> (veja <span className="mono">.env.example</span> e <span className="mono">docs/integrations/MICROSOFT_TEAMS.md</span>).</p></div>;
}
