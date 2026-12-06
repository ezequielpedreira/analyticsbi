import { cookies } from "next/headers";
import { requireCtx } from "../../session";
import { createMcpKeyAction } from "../../actions";
import { env } from "@/lib/server/env";
import { TOOL_NAMES } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

export default async function McpPage() {
  await requireCtx();
  const newKey = (await cookies()).get("aos_new_mcp_key")?.value;
  const url = `${env().APP_BASE_URL}/api/mcp`;
  return (
    <>
      <h1>Servidor MCP — analytics-os-teams-mcp</h1>
      <p className="sub">Interface de ferramentas para agentes. Não expõe tokens Microsoft; cada chave fica presa ao seu usuário e workspace.</p>
      <div className="card">
        <h2>Endpoint (Streamable HTTP)</h2>
        <p className="mono">{url}</p>
        <p className="small muted">Header: <span className="mono">Authorization: Bearer aos_…</span></p>
        <form action={createMcpKeyAction}><button>Gerar nova chave</button></form>
        {newKey && <div className="flash ok">Copie agora (não será exibida novamente): <span className="mono">{newKey}</span></div>}
      </div>
      <div className="card"><h2>Ferramentas</h2><div className="row">{TOOL_NAMES.map((t) => <span key={t} className="badge mono">{t}</span>)}</div></div>
    </>
  );
}
