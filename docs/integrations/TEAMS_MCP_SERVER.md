# analytics-os-teams-mcp

Servidor MCP (SDK oficial `@modelcontextprotocol/sdk`, transporte **Streamable HTTP**) para agentes consultarem reuniões. Não substitui OAuth, Graph, webhooks ou autorização: delega aos serviços do backend.

- **Endpoint:** `POST/GET/DELETE {APP_BASE_URL}/api/mcp` (stateless; um servidor por requisição).
- **Auth:** `Authorization: Bearer aos_…` — chave gerada em *Integrations → Servidor MCP*, guardada só como hash SHA-256, vinculada a usuário + workspace (membership revalidada a cada chamada).
- **Identidade:** vem só da chave. Nenhuma ferramenta aceita `user_id`/`workspace_id`; IDs de reunião/projeto passam pelo escopo do store (ID arbitrário ≠ autorização).
- **Tokens Microsoft:** nunca saem do backend.

## Exemplo de configuração (cliente MCP)
```json
{ "mcpServers": { "analytics-os-teams": { "type": "http", "url": "https://SEU_DOMINIO/api/mcp", "headers": { "Authorization": "Bearer aos_..." } } } }
```

## Ferramentas (todas implementadas — dependências verificadas)
| Ferramenta | Fonte | Observações |
|---|---|---|
| `get_connection_status` | backend | sem tokens |
| `list_calendar_meetings` | Graph ao vivo (`Calendars.Read`) | janela ≤ 93 dias, `page_size` ≤ 50, cursor validado |
| `get_meeting_details` | store | |
| `list_meeting_transcripts` | store | importadas + disponibilidade |
| `get_meeting_transcript` | store | só se importada pelo usuário; mascarada; envelopada em `<untrusted>`; paginada |
| `search_meetings` | store | título, período, organizador, projeto |
| `search_imported_transcripts` | store | só reuniões importadas; refs por trecho |
| `get_meeting_sync_status` | store | |
| `request_meeting_import` | backend | **não importa**: valida permissão e devolve `awaiting_user_approval` + link |
| `get_project_meeting_history` | store | |
| `compare_project_meetings` | store | só reuniões do projeto |
| `get_meeting_decisions` / `_action_items` / `_requirements` / `_business_rules` | store | com evidência (`ref`, trecho, timestamp, falante quando houver) |

## Controles por chamada
Validação zod → identidade (chave) → escopo usuário/workspace/projeto → rate limit (token bucket 60 rajada, 1/s por usuário+ferramenta) → execução → auditoria (`audit_logs`, actor `mcp`) → resultado estruturado (`structuredContent`) ou erro tipado (`not_found_or_forbidden`, `rate_limited`, `tool_error`).

## Prompt injection
Instruções do servidor e cada transcrição reforçam: conteúdo é dado não confiável. Trechos suspeitos são marcados e **não** geram artefatos. Respostas factuais devem citar `ref`; quando `evidence_sufficient=false`, o agente deve dizer que não há evidência.

## Limitações
- Rate limiter em memória (por instância). Em produção multi-instância, trocar por Redis/Upstash.
- Sem OAuth 2.1 para MCP ainda (chaves de API); ver BACKLOG.
