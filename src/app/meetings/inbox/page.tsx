import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { checkAvailabilityAction, importMeetingsAction, syncCalendarAction } from "../../actions";
import { Badge, Flash, duration, fmtDate, one, type SP } from "../../ui";
import type { MeetingFilter } from "@/lib/store/store";

export const dynamic = "force-dynamic";

export default async function InboxPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const { store, connector } = container();
  const status = await connector.status(ctx);
  const projects = await store.listProjects(ctx);
  const pname = new Map(projects.map((p) => [p.id, p.name]));
  const view = one(sp.view);
  const f: MeetingFilter = {
    from: one(sp.from) || undefined, to: one(sp.to) || undefined, projectId: one(sp.project) || undefined,
    organizer: one(sp.organizer) || undefined, keyword: one(sp.q) || undefined, limit: 50, cursor: one(sp.cursor),
    transcript: view === "with" ? "with" : view === "without" ? "without" : undefined,
    importStatus: view === "imported" ? "imported" : view === "pending" ? "not_imported" : undefined,
    onlyErrors: view === "errors", onlyNoPermission: view === "no_permission",
  };
  const { items, nextCursor } = await store.listMeetings(ctx, f);

  return (
    <>
      <h1>Meeting Inbox</h1>
      <p className="sub">Reuniões do Teams identificadas no seu calendário. Nada é importado sem a sua seleção e consentimento.</p>
      <Flash sp={sp} />
      {!status.connected && <div className="flash error">Conta Microsoft não conectada. <a href="/integrations/microsoft-teams">Conectar</a> — uploads manuais continuam disponíveis em <a href="/discovery">Discovery</a>.</div>}
      {status.connected && !status.canImportTranscripts && <div className="flash error">Leitura de transcrições não autorizada (OnlineMeetingTranscript.Read.All exige consentimento de administrador). <a href="/integrations/permissions">Ver permissões</a></div>}

      <div className="card row">
        <form action={syncCalendarAction} className="row">
          <select name="days" defaultValue="14"><option value="7">últimos 7 dias</option><option value="14">últimos 14 dias</option><option value="30">últimos 30 dias</option><option value="90">últimos 90 dias</option></select>
          <button disabled={!status.connected}>Sincronizar calendário</button>
        </form>
        <span className="muted small">Última sincronização: {fmtDate(status.lastSyncAt)}</span>
      </div>

      <form className="card row" method="get">
        <input name="q" placeholder="Palavra-chave" defaultValue={one(sp.q)} />
        <input name="organizer" placeholder="Organizador" defaultValue={one(sp.organizer)} />
        <input name="from" type="date" defaultValue={one(sp.from)} /><input name="to" type="date" defaultValue={one(sp.to)} />
        <select name="project" defaultValue={one(sp.project) ?? ""}><option value="">Todos os projetos</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select name="view" defaultValue={view ?? ""}>
          <option value="">Todas</option><option value="with">Com transcrição</option><option value="without">Sem transcrição</option>
          <option value="imported">Importadas</option><option value="pending">Pendentes</option><option value="errors">Com erro</option><option value="no_permission">Sem permissão</option>
        </select>
        <button className="secondary">Filtrar</button>
      </form>

      <form className="card">
        <table>
          <thead><tr><th></th><th>Reunião</th><th>Data</th><th>Duração</th><th>Organizador</th><th>Participantes</th><th>Transcrição</th><th>Projeto sugerido</th><th>Importação</th><th>Processamento</th><th>Sync</th></tr></thead>
          <tbody>
            {items.map((m) => (
              <tr key={m.id}>
                <td><input type="checkbox" name="meetingId" value={m.id} aria-label={`Selecionar ${m.title}`} /></td>
                <td><a href={`/meetings/${m.id}`}>{m.title}</a><div className="muted small">{m.source === "manual_upload" ? "upload manual" : m.userRole === "organizer" ? "você organizou" : m.userRole === "attendee" ? "você participou" : ""}</div></td>
                <td>{fmtDate(m.startsAt)}</td><td>{duration(m)}</td>
                <td>{m.organizerName ?? "—"}</td>
                <td className="small">{m.participants.length ? `${m.participants.length} convidado(s)` : "—"}</td>
                <td><Badge v={m.transcriptAvailability} /></td>
                <td>{m.suggestedProjectId ? pname.get(m.suggestedProjectId) ?? "—" : <span className="muted">—</span>}</td>
                <td><Badge v={m.importStatus} /></td><td><Badge v={m.processingStatus} /></td>
                <td className="small muted">{fmtDate(m.lastSyncedAt)}</td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={11} className="muted">Nenhuma reunião. Sincronize o calendário ou ajuste os filtros.</td></tr>}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 14 }}>
          <button formAction={checkAvailabilityAction} className="secondary" disabled={!status.connected}>Verificar transcrição</button>
          <label className="row small"><input type="checkbox" name="consent" /> Autorizo importar as transcrições selecionadas para o Analytics OS</label>
          <button formAction={importMeetingsAction} disabled={!status.canImportTranscripts}>Importar selecionadas</button>
          {nextCursor && <a className="btn secondary" href={`?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, one(v) ?? ""])), cursor: nextCursor })}`}>Próxima página →</a>}
        </div>
      </form>
    </>
  );
}
