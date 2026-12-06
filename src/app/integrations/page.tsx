import { requireCtx } from "../session";
import { container } from "@/lib/server/container";
import { Badge } from "../ui";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const ctx = await requireCtx();
  const s = await container().connector.status(ctx);
  return (
    <>
      <h1>Integrações</h1>
      <div className="grid g3">
        <div className="card"><h2>Microsoft Teams</h2><p className="muted small">Reuniões e transcrições autorizadas via Microsoft Graph.</p><Badge v={s.status} /> <a href="/integrations/microsoft-teams">Gerenciar →</a></div>
        <div className="card"><h2>Servidor MCP</h2><p className="muted small">analytics-os-teams-mcp para agentes de IA (Streamable HTTP).</p><a href="/integrations/mcp">Configurar →</a></div>
        <div className="card"><h2>Microsoft Fabric / Power BI</h2><p className="muted small">Phase 4 — Connected Analytics.</p><span className="badge">planejado</span></div>
      </div>
    </>
  );
}
