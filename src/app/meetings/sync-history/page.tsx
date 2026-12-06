import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { Badge, fmtDate } from "../../ui";

export const dynamic = "force-dynamic";

export default async function SyncHistoryPage() {
  const ctx = await requireCtx();
  const runs = await container().store.listSyncRuns(ctx, 50);
  return (
    <>
      <h1>Synchronization History</h1>
      <div className="card">
        <table>
          <thead><tr><th>Início</th><th>Tipo</th><th>Status</th><th>Vistos</th><th>Gravados</th><th>Fim</th><th>Erros</th></tr></thead>
          <tbody>{runs.map((r) => (
            <tr key={r.id}><td>{fmtDate(r.startedAt)}</td><td>{r.kind}</td><td><Badge v={r.status} /></td><td>{r.itemsSeen}</td><td>{r.itemsUpserted}</td><td>{fmtDate(r.finishedAt)}</td>
              <td className="small">{r.errors.map((e, i) => <div key={i}><span className="mono">{e.code}</span> {e.message}</div>)}</td></tr>
          ))}
            {!runs.length && <tr><td colSpan={7} className="muted">Nenhuma sincronização registrada.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
