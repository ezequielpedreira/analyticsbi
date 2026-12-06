import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcp } from "@/lib/server/auth";
import { container } from "@/lib/server/container";
import { env } from "@/lib/server/env";
import { createTeamsMcpServer } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * analytics-os-teams-mcp via Streamable HTTP (stateless: um servidor por requisição,
 * vinculado ao AuthContext da chave de API — sem sessão compartilhada entre usuários).
 */
async function handle(req: Request) {
  const ctx = await authenticateMcp(req);
  if (!ctx) {
    return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null }), {
      status: 401, headers: { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="analytics-os-teams-mcp"' },
    });
  }
  const c = container();
  const server = createTeamsMcpServer({ store: c.store, connector: c.connector, meetings: c.meetings, publicBaseUrl: env().APP_BASE_URL }, ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
