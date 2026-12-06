import { notFound } from "next/navigation";
import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { authorizeAndProcessAction, checkAvailabilityAction, deleteTranscriptAction, importMeetingsAction, reviewArtifactAction, setProjectAction } from "../../actions";
import { Badge, Flash, fmtDate, type SP } from "../../ui";
import { formatMs } from "@/lib/transcripts/parse";
import type { ArtifactKind } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const KINDS: [ArtifactKind, string][] = [
  ["summary", "Resumo"], ["requirement", "Requisitos"], ["decision", "Decisões"], ["business_rule", "Regras de negócio"],
  ["indicator", "Indicadores"], ["action_item", "Tarefas"], ["blocker", "Impedimentos"], ["data_source", "Fontes de dados"],
];

/** Meeting Details + Meeting Intelligence: transcrição à esquerda, artefatos e revisão à direita. */
export default async function MeetingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await requireCtx();
  const { meetings, store } = container();
  const detail = await meetings.meetingDetail(ctx, id).catch(() => null);
  if (!detail) notFound();
  const { meeting: m, segments, artifacts, transcripts } = detail;
  const projects = await store.listProjects(ctx);
  const segBySeq = new Map(segments.map((s) => [s.id, s]));
  const flagged = segments.filter((s) => s.suspiciousInstruction).length;

  return (
    <>
      <h1>{m.title}</h1>
      <p className="sub">{fmtDate(m.startsAt)} · {m.organizerName ?? "organizador não informado"} · <Badge v={m.transcriptAvailability} /> <Badge v={m.importStatus} /> <Badge v={m.processingStatus} /></p>
      <Flash sp={sp} />

      <div className="card row">
        {m.source === "microsoft_teams" && m.importStatus !== "imported" && (
          <form className="row">
            <input type="hidden" name="meetingId" value={m.id} /><input type="hidden" name="returnTo" value={`/meetings/${m.id}`} />
            <button formAction={checkAvailabilityAction} className="secondary">Verificar transcrição</button>
            <label className="row small"><input type="checkbox" name="consent" /> Autorizo importar esta transcrição</label>
            <button formAction={importMeetingsAction}>Importar</button>
          </form>
        )}
        {m.importStatus === "imported" && !m.aiProcessingAuthorized && (
          <form action={authorizeAndProcessAction} className="row">
            <input type="hidden" name="meetingId" value={m.id} />
            <label className="row small"><input type="checkbox" name="consent" /> Revisei a transcrição e autorizo o processamento pelo Discovery Engine (executado localmente; nenhum provedor externo)</label>
            <button>Processar</button>
          </form>
        )}
        <form action={setProjectAction} className="row">
          <input type="hidden" name="meetingId" value={m.id} /><input type="hidden" name="decision" value="confirmed" />
          <select name="projectId" defaultValue={m.suggestedProjectId ?? ""} required>
            <option value="" disabled>Projeto…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="secondary">Confirmar projeto</button>
        </form>
        {m.importStatus === "imported" && (
          <form action={deleteTranscriptAction}><input type="hidden" name="meetingId" value={m.id} /><button className="danger">Excluir transcrição</button></form>
        )}
      </div>

      <div className="split">
        <section className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2>Transcrição original</h2>
            <span className="small muted">{transcripts[0] ? (transcripts[0].speakerAttributed ? "com falantes" : "sem identificação de falantes") : ""}{flagged ? ` · ⚠️ ${flagged} trecho(s) com possível instrução injetada` : ""}</span>
          </div>
          {!segments.length && <p className="muted">Transcrição ainda não importada.</p>}
          <div className="scroll">
            {segments.map((s) => (
              <div key={s.id} id={`seg-${s.seq}`} className={`seg ${s.suspiciousInstruction ? "flagged" : ""}`}>
                <span className="ts">{formatMs(s.startMs)}</span>
                <div><b className="small">{s.speaker ?? "Falante não identificado"}</b><div>{s.maskedText}</div>
                  {s.suspiciousInstruction && <div className="small" style={{ color: "var(--danger)" }}>Tratado como dado — não é executado nem usado para extração.</div>}</div>
              </div>
            ))}
          </div>
          {segments.length > 0 && <a href={`/meetings/${m.id}/transcript`} className="small">Abrir no Transcript Viewer →</a>}
        </section>

        <section>
          {KINDS.map(([kind, title]) => {
            const list = artifacts.filter((a) => a.kind === kind);
            if (!list.length) return null;
            return (
              <div key={kind} className="card">
                <h2>{title} <span className="muted small">({list.length})</span></h2>
                {list.map((a) => (
                  <div key={a.id} className={`art ${a.kind}`}>
                    <div style={{ whiteSpace: "pre-wrap" }}>{a.content}</div>
                    <div className="row small muted">
                      {a.owner && <span>Responsável: {a.owner}</span>}{a.dueDate && <span>Prazo: {a.dueDate}</span>}
                      <span>Confiança {Math.round(a.confidence * 100)}%</span><Badge v={a.reviewStatus} />
                    </div>
                    {a.evidence.map((e, i) => {
                      const seg = segBySeq.get(e.segmentId);
                      return <div key={i} className="quote">↳ <a href={`#seg-${seg?.seq ?? 0}`}>{formatMs(e.startMs)}</a> {e.speaker ? `${e.speaker}: ` : ""}“{e.quote}”</div>;
                    })}
                    {a.kind !== "summary" && (
                      <div className="row" style={{ marginTop: 8 }}>
                        <form action={reviewArtifactAction}><input type="hidden" name="artifactId" value={a.id} /><input type="hidden" name="meetingId" value={m.id} /><input type="hidden" name="status" value="approved" /><button className="secondary">Aprovar</button></form>
                        <form action={reviewArtifactAction}><input type="hidden" name="artifactId" value={a.id} /><input type="hidden" name="meetingId" value={m.id} /><input type="hidden" name="status" value="rejected" /><button className="secondary">Rejeitar</button></form>
                        <details><summary>Editar</summary>
                          <form action={reviewArtifactAction} className="grid" style={{ marginTop: 6 }}>
                            <input type="hidden" name="artifactId" value={a.id} /><input type="hidden" name="meetingId" value={m.id} /><input type="hidden" name="status" value="edited" />
                            <textarea name="content" defaultValue={a.content} />
                            <div className="row"><input name="owner" placeholder="Responsável" defaultValue={a.owner ?? ""} /><input name="dueDate" type="date" /><button>Salvar</button></div>
                          </form>
                        </details>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
          {!artifacts.length && <div className="card muted">Nenhum artefato extraído ainda. Importe/revise a transcrição e autorize o processamento.</div>}
        </section>
      </div>
    </>
  );
}
