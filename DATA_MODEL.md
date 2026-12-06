# Modelo de dados

Migrations: `supabase/migrations/0001_core.sql`, `0002_connected_meetings.sql`.

## Núcleo
`workspaces` · `workspace_members (role)` · `projects (keywords, technologies)`.

## Connected Meetings
| Tabela | Conteúdo | Unicidade / notas |
|---|---|---|
| `integration_connections` | conta Microsoft, `ms_tenant_id`, `ms_user_id`, escopos, status, modo de sync | (workspace, user, provider) |
| `vault_private.integration_tokens` | tokens **criptografados** | 1 por conexão; só via funções `vault_*` (service_role) |
| `vault_private.oauth_states` | state + verifier PKCE criptografado, TTL | consumo único |
| `integration_permissions` | escopo, tipo, admin consent, concedida | (connection, scope) |
| `integration_sync_runs` / `integration_sync_errors` | histórico e erros (código Graph) | |
| `meeting_sources` | manual_upload / microsoft_teams | |
| `meetings` | metadados, papel do usuário, disponibilidade, status de importação/processamento, `retention_until`, `version` | (workspace, user, external_event_id) |
| `meeting_participants` | nome/e-mail quando autorizados | (meeting, email) |
| `meeting_transcripts` | formato, atribuição de falante, SHA-256, caminho no storage privado, flags de injeção | (meeting, external_transcript_id), (meeting, sha256) |
| `transcript_segments` | seq, timestamps, falante (nullable), texto e texto mascarado, flag suspeita | (transcript, seq) |
| `meeting_import_rules` | critérios, modo, `enabled=false` padrão | |
| `meeting_project_links` | suggested/confirmed/rejected + confiança + justificativa | (meeting, project) |
| `meeting_processing_jobs` | fila com `idempotency_key`, tentativas, `run_after` | idempotency_key única |
| `meeting_artifacts` | tipo, chave, conteúdo, owner, prazo, confiança, revisão | |
| `meeting_decisions`, `meeting_action_items` | **views** sobre `meeting_artifacts` | `security_invoker` |
| `meeting_evidence` | artefato ↔ segmento + trecho + timestamp | |
| `meeting_change_events` | mudança, anterior, proposto, reuniões, evidência, aprovação | |
| `webhook_subscriptions` | id externo, recurso, hash do clientState, expiração | |
| `webhook_notifications_seen` | chaves de deduplicação | |
| `audit_logs` | ator, ação, alvo, resultado | |
| `mcp_api_keys` | hash da chave, revogação | |

## Controle de acesso
RLS em todas as tabelas: dono (`user_id = auth.uid()`) + membership do workspace; tabelas de conhecimento (artefatos, segmentos, mudanças) visíveis a membros do workspace. O backend usa service role e **sempre** filtra por `AuthContext`. Tokens: sem acesso para `anon`/`authenticated`.
