import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { reviewChangeAction } from "../../actions";
import { Badge, fmtDate, one, type SP } from "../../ui";
import { formatMs } from "@/lib/transcripts/parse";

export const dynamic = "force-dynamic";

const CHANGE_LABEL: Record<string, string> = {
  new_requirement: "Novo requisito", changed_requirement: "Requisito alterado", cancelled_requirement: "Requisito cancelado", scope_change: "Mudança de escopo",
  changed_business_rule: "Regra de negócio alterada", conflicting_decision: "Decisão conflitante", superseded_decision: "Decisão substituída",
  resolved_action_item: "Pendência resolvida", new_blocker: "Novo impedimento", new_indicator: "Indicador adicionado", data_source_change: "Fonte de dados",
  owner_change: "Mudança de responsável", deadline_change: "Mudança de prazo",
};

export default async function TimelinePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const { store, meetings } = container();
  const projects = await store.listProjects(ctx);
  const projectId = one(sp.project) ?? projects[0]?.id;
  const t = projectId ? await meetings.projectTimeline(ctx, projectId) : null;
  return (
    <>
      <h1>Meeting Timeline</h1>
      <p className="sub">Histórico cronológico das reuniões confirmadas no projeto, com decisões, requisitos e mudanças.</p>
      <form className="card row" method="get">
        <select name="project" defaultValue={projectId}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button className="secondary">Ver</button>
        {projectId && <a href={`/meetings/compare?project=${projectId}`}>Comparar duas reuniões →</a>}
      </form>
      {!t && <div className="card muted">Crie um projeto e confirme reuniões nele.</div>}
      {t && (
        <div className="split">
          <div className="card timeline">
            {t.entries.map(({ meeting: m, artifacts }) => (
              <div key={m.id} className="item">
                <div><b><a href={`/meetings/${m.id}`}>{m.title}</a></b> <span className="muted small">{fmtDate(m.startsAt)}</span></div>
                <div className="small" style={{ whiteSpace: "pre-wrap" }}>{artifacts.find((a) => a.kind === "summary")?.content ?? "Ainda não processada."}</div>
                <div className="row small muted">
                  {(["decision", "requirement", "business_rule", "indicator", "action_item", "blocker"] as const).map((k) => {
                    const n = artifacts.filter((a) => a.kind === k).length;
                    return n ? <span key={k}>{n} {k.replace("_", " ")}</span> : null;
                  })}
                </div>
              </div>
            ))}
            {!t.entries.length && <p className="muted">Nenhuma reunião confirmada neste projeto.</p>}
          </div>
          <div className="card">
            <h2>Mudanças identificadas</h2>
            {t.changes.map((c) => (
              <div key={c.id} className="art">
                <div className="row"><b>{CHANGE_LABEL[c.changeType] ?? c.changeType}</b><Badge v={c.approvalStatus} /></div>
                {c.previousValue && <div className="small">Antes: {c.previousValue}</div>}
                {c.proposedValue && <div className="small">Proposto: {c.proposedValue}</div>}
                <div className="quote">Evidência {formatMs(c.evidenceStartMs)}: “{c.evidenceQuote}” · <a href={`/meetings/${c.sourceMeetingId}`}>reunião de origem</a> · {fmtDate(c.identifiedAt)}</div>
                <form action={reviewChangeAction} className="row" style={{ marginTop: 6 }}>
                  <input type="hidden" name="changeId" value={c.id} />
                  <button name="decision" value="approved" className="secondary">Aprovar</button><button name="decision" value="rejected" className="secondary">Rejeitar</button>
                </form>
              </div>
            ))}
            {!t.changes.length && <p className="muted">Sem mudanças detectadas.</p>}
          </div>
        </div>
      )}
    </>
  );
}
