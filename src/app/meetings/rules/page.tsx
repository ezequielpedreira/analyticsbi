import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { deleteRuleAction, saveRuleAction, setSyncModeAction, toggleRuleAction } from "../../actions";
import { Badge } from "../../ui";

export const dynamic = "force-dynamic";

export default async function RulesPage() {
  const ctx = await requireCtx();
  const { store } = container();
  const [rules, projects, conn] = await Promise.all([store.listRules(ctx), store.listProjects(ctx), store.getConnection(ctx)]);
  return (
    <>
      <h1>Import Rules</h1>
      <p className="sub">Modo manual é o padrão. Regras automáticas ficam desabilitadas até você ativá-las, e as permissões são revalidadas antes de cada importação.</p>
      <form action={setSyncModeAction} className="card row">
        <b>Modo de sincronização:</b>
        <select name="mode" defaultValue={conn?.syncMode ?? "manual"} disabled={!conn}>
          <option value="manual">Manual — você escolhe cada reunião</option>
          <option value="semi_automatic">Semiautomático — regras geram sugestões</option>
          <option value="automatic">Automático — regras “importar” importam sozinhas</option>
        </select>
        <button className="secondary" disabled={!conn}>Salvar</button>
      </form>
      <div className="card">
        <table>
          <thead><tr><th>Regra</th><th>Critérios</th><th>Ação</th><th>Status</th><th></th></tr></thead>
          <tbody>{rules.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td className="small">{[r.keyword && `contém “${r.keyword}”`, r.projectId && `projeto ${projects.find((p) => p.id === r.projectId)?.name}`, r.organizerEmails.length && `organizadores: ${r.organizerEmails.join(", ")}`, r.recurringOnly && "só recorrentes", (r.windowStart || r.windowEnd) && `período ${r.windowStart ?? "…"} → ${r.windowEnd ?? "…"}`].filter(Boolean).join(" · ")}</td>
              <td>{r.mode === "auto_import" ? "importar" : "sugerir"}</td>
              <td><Badge v={r.enabled ? "active" : "paused"} /></td>
              <td className="row">
                <form action={toggleRuleAction}><input type="hidden" name="id" value={r.id} /><button className="secondary">{r.enabled ? "Pausar" : "Ativar"}</button></form>
                <form action={deleteRuleAction}><input type="hidden" name="id" value={r.id} /><button className="danger">Excluir</button></form>
              </td>
            </tr>))}
            {!rules.length && <tr><td colSpan={5} className="muted">Nenhuma regra.</td></tr>}
          </tbody>
        </table>
      </div>
      <form action={saveRuleAction} className="card grid g3">
        <h2 style={{ gridColumn: "1 / -1" }}>Nova regra</h2>
        <input name="name" placeholder="Nome da regra" required />
        <input name="keyword" placeholder="Palavra-chave no título" />
        <select name="projectId" defaultValue=""><option value="">Qualquer projeto</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <input name="organizers" placeholder="E-mails de organizadores autorizados" />
        <input name="windowStart" type="date" /><input name="windowEnd" type="date" />
        <select name="mode" defaultValue="suggest"><option value="suggest">Sugerir</option><option value="auto_import">Importar automaticamente</option></select>
        <label className="row small"><input type="checkbox" name="recurringOnly" /> Só reuniões recorrentes</label>
        <label className="row small"><input type="checkbox" name="enabled" /> Ativar agora</label>
        <div><button>Salvar regra</button></div>
      </form>
    </>
  );
}
