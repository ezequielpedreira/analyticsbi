import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { disconnectAction, verifyConnectionAction } from "../../actions";
import { Badge, Flash, NotConfigured, fmtDate, type SP } from "../../ui";

export const dynamic = "force-dynamic";

export default async function TeamsConnectionPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const { connector, store } = container();
  const s = await connector.status(ctx);
  const runs = await store.listSyncRuns(ctx, 5);
  const errors = runs.flatMap((r) => r.errors).slice(0, 5);
  return (
    <>
      <h1>Microsoft Teams Connection</h1>
      <p className="sub">Autenticação delegada (OAuth 2.0 Authorization Code + PKCE). O app só acessa o que a sua conta pode acessar.</p>
      <Flash sp={sp} />
      {!s.configured && <NotConfigured what="Aplicativo Microsoft Entra ID" />}
      <div className="grid g2">
        <div className="card">
          <h2>Status</h2>
          <p><Badge v={s.status} /></p>
          {s.account && <table><tbody>
            <tr><th>Usuário</th><td>{s.account.displayName} <span className="muted">({s.account.userPrincipalName})</span></td></tr>
            <tr><th>Tenant</th><td className="mono">{s.account.tenantId}</td></tr>
            <tr><th>Última sincronização</th><td>{fmtDate(s.lastSyncAt)}</td></tr>
            <tr><th>Modo</th><td>{s.syncMode}</td></tr>
          </tbody></table>}
          {s.lastError && <p className="small" style={{ color: "var(--danger)" }}>{s.lastError}</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <a className="btn" href="/api/integrations/microsoft/connect" aria-disabled={!s.configured}>{s.connected ? "Renovar autenticação" : "Conectar conta Microsoft"}</a>
            {s.connected && !s.canImportTranscripts && <a className="btn secondary" href="/api/integrations/microsoft/connect?transcripts=1">Solicitar acesso a transcrições</a>}
            {s.connected && <form action={verifyConnectionAction}><button className="secondary">Verificar conexão</button></form>}
          </div>
        </div>
        <div className="card">
          <h2>Permissões</h2>
          <table><tbody>{s.permissions.map((p) => (
            <tr key={p.scope}><td className="mono">{p.scope}</td><td>{p.granted ? <span className="badge ok">concedida</span> : <span className="badge warn">não concedida</span>}</td><td className="small muted">{p.adminConsentRequired ? "exige admin" : "usuário consente"}</td></tr>
          ))}</tbody></table>
          <p className="small"><a href="/integrations/permissions">Matriz completa e instruções de consentimento administrativo →</a></p>
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <h2>Erros e limitações recentes</h2>
          {errors.map((e, i) => <div key={i} className="small"><span className="mono">{e.code}</span> {e.message}</div>)}
          {!errors.length && <p className="muted small">Sem erros recentes.</p>}
          <ul className="small muted">
            <li>Participar de uma reunião não garante acesso à transcrição.</li>
            <li>Transcrições só existem se alguém iniciou a transcrição no Teams; o Analytics OS nunca a ativa.</li>
            <li>Live events e reuniões criadas via API sem evento de calendário não são suportados.</li>
            <li>O administrador pode bloquear o acesso via Graph (GraphAccessToTranscriptsDisabled).</li>
          </ul>
        </div>
        <div className="card">
          <h2>Desconectar / revogar</h2>
          <form action={disconnectAction} className="grid">
            <label className="row small"><input type="checkbox" name="deleteContent" /> Também excluir transcrições e artefatos importados do Teams</label>
            <div><button className="danger" disabled={!s.account}>Desconectar conta</button></div>
          </form>
          <p className="small muted">Desconectar apaga os tokens imediatamente. Para revogar o consentimento no lado Microsoft, remova o app em <a href="https://myapps.microsoft.com" target="_blank" rel="noreferrer">myapps.microsoft.com</a> (ou peça ao administrador no Entra ID).</p>
        </div>
      </div>
    </>
  );
}
