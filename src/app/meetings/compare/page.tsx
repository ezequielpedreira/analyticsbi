import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { diffMeetings } from "@/lib/discovery/compare";
import { fmtDate, one, type SP } from "../../ui";
import type { Artifact } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const List = ({ items }: { items: Artifact[] }) => <>{items.map((a) => <div key={a.id} className={`art ${a.kind}`}><span className="badge">{a.kind}</span> {a.content}</div>)}{!items.length && <p className="muted small">—</p>}</>;

export default async function ComparePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const { store } = container();
  const projects = await store.listProjects(ctx);
  const projectId = one(sp.project) ?? projects[0]?.id;
  const ms = projectId ? await store.listProjectMeetings(ctx, projectId) : [];
  const a = one(sp.a); const b = one(sp.b);
  const ok = a && b && ms.some((m) => m.id === a) && ms.some((m) => m.id === b);
  const d = ok ? diffMeetings(
    (await store.listArtifacts(ctx, { meetingId: a })).filter((x) => x.kind !== "summary"),
    (await store.listArtifacts(ctx, { meetingId: b })).filter((x) => x.kind !== "summary"),
  ) : null;
  const opt = ms.map((m) => <option key={m.id} value={m.id}>{fmtDate(m.startsAt)} — {m.title}</option>);
  return (
    <>
      <h1>Meeting Comparison</h1>
      <form className="card row" method="get">
        <select name="project" defaultValue={projectId}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select name="a" defaultValue={a ?? ""}><option value="">Reunião A</option>{opt}</select>
        <select name="b" defaultValue={b ?? ""}><option value="">Reunião B</option>{opt}</select>
        <button>Comparar</button>
      </form>
      {d && (
        <div className="grid g3">
          <div className="card"><h2>Só na A</h2><List items={d.onlyInFirst} /></div>
          <div className="card"><h2>Alterados</h2>{d.changed.map((c) => <div key={c.key} className="art"><div className="small muted">Antes</div>{c.before.content}<div className="small muted">Depois</div>{c.after.content}</div>)}{!d.changed.length && <p className="muted small">—</p>}</div>
          <div className="card"><h2>Só na B</h2><List items={d.onlyInSecond} /></div>
        </div>
      )}
    </>
  );
}
