import { requireCtx } from "../../session";
import { container } from "@/lib/server/container";
import { PERMISSIONS_MATRIX, hasScope } from "@/lib/microsoft/permissions";

export const dynamic = "force-dynamic";

export default async function PermissionsPage() {
  const ctx = await requireCtx();
  const conn = await container().store.getConnection(ctx);
  const granted = conn?.grantedScopes ?? [];
  return (
    <>
      <h1>Integration Permissions</h1>
      <p className="sub">Matriz verificada na documentação oficial do Microsoft Graph (v1.0). O MVP solicita apenas as linhas marcadas como MVP.</p>
      <div className="card">
        <table>
          <thead><tr><th>Funcionalidade</th><th>Endpoint</th><th>Permissão</th><th>Tipo</th><th>Admin</th><th>Limitações</th><th>Fase</th><th>Sua conta</th></tr></thead>
          <tbody>{PERMISSIONS_MATRIX.map((r) => (
            <tr key={r.feature}>
              <td>{r.feature}{r.usedByMvp && <span className="badge ok" style={{ marginLeft: 6 }}>MVP</span>}</td>
              <td className="mono">{r.endpoint}<div className="muted">{r.apiVersion}</div></td>
              <td className="mono">{r.permission}</td><td>{r.permissionType}</td>
              <td>{r.adminConsent === true ? "sim" : r.adminConsent === "tenant_policy" ? "sim + política" : "não"}</td>
              <td className="small">{r.limitations}<div className="muted">Tipos: {r.meetingTypes}</div></td>
              <td>{r.phase}</td>
              <td>{r.permissionType === "delegated" ? (hasScope(granted, r.permission.split(" ")[0]!) ? <span className="badge ok">concedida</span> : <span className="badge warn">não</span>) : <span className="muted small">n/a</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="card">
        <h2>Consentimento administrativo</h2>
        <p className="small">OnlineMeetingTranscript.Read.All (delegada) exige que um administrador do tenant conceda consentimento em nome da organização. Envie ao administrador a URL gerada em <a href="/api/integrations/microsoft/admin-consent">/api/integrations/microsoft/admin-consent</a> ou siga <span className="mono">docs/integrations/MICROSOFT_TEAMS.md</span>.</p>
      </div>
    </>
  );
}
