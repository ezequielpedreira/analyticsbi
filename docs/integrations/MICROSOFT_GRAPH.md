# Microsoft Graph — camada de integração

Código: `src/lib/microsoft/` — **separado** do servidor MCP (`src/lib/mcp/`).

| Arquivo | Responsabilidade |
|---|---|
| `oauth.ts` | PKCE, URL de autorização, URL de admin consent, troca de código, refresh, validação do id_token |
| `graph-client.ts` | HTTP com retry/backoff exponencial + jitter, `Retry-After`, paginação `@odata.nextLink`, erros tipados com `innerError.code`, allowlist `https://graph.microsoft.com/` |
| `teams-graph.ts` | `me`, `calendarView`, `resolveOnlineMeeting(joinWebUrl)`, `listTranscripts`, `getTranscriptContent` (com fallback sem falantes) e `availabilityFromError` |
| `permissions.ts` | Matriz de permissões e escopos por etapa |

## Regras
- Somente **v1.0**. Qualquer uso futuro de beta deve ser registrado aqui e em `PERMISSIONS_MATRIX.md`.
- Ramificar por `innerError.code`, nunca pela mensagem.
- Retry apenas em 429/503/504 e erros de rede (máx. 5 tentativas; `Retry-After` limitado a 120 s).
- Cursor de paginação recebido de clientes (ex.: MCP) só é aceito se apontar para `https://graph.microsoft.com/v1.0/me/calendarView`.
- O backend sincroniza sem depender de sessão de agente: rotas, jobs e MCP chamam os mesmos serviços.

## Códigos tratados
| Código | Efeito |
|---|---|
| `GraphAccessToTranscriptsDisabled` (403) | `transcript_availability = disabled_by_admin` |
| `SpeakerAttributionNotAllowed` (403) | refaz com `application/vnd.microsoft.graph.transcript+text` (sem falantes) |
| 401/403 genérico | `permission_required` |
| 404 | `none` |
| `invalid_grant` / `interaction_required` (token) | conexão `needs_reauth` |
| 429/503/504 | retry com backoff |
