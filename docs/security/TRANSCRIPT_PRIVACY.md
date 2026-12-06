# Privacidade de transcrições

Transcrições corporativas podem conter dados pessoais, estratégicos, jurídicos e confidenciais. Princípios aplicados:

| Controle | Implementação |
|---|---|
| Menor privilégio | Escopos em duas etapas; nenhuma permissão de aplicação; nada de `ReadWrite` |
| Consentimento explícito | Checkbox obrigatório para importar; segunda autorização para processar; regras automáticas desligadas por padrão |
| Isolamento entre tenants/usuários | Toda consulta filtrada por `workspace_id` + `user_id` no backend **e** RLS no Postgres; MCP com identidade da chave |
| Criptografia | Tokens AES-256-GCM (`TOKEN_ENCRYPTION_KEY` fora do banco) em `vault_private`, acessível só por funções `SECURITY DEFINER` do `service_role`; TLS em trânsito; Supabase criptografa em repouso |
| Storage privado | Bucket `transcripts` com `public = false` |
| Auditoria | `audit_logs`: conexão, importação, processamento, revisão, exclusão, cada chamada MCP (permitida/negada) |
| Retenção configurável | `TRANSCRIPT_RETENTION_DAYS` + colunas `retention_until` (job de expurgo no BACKLOG) |
| Exclusão | "Excluir transcrição" remove arquivo, segmentos e artefatos; desconectar pode apagar tudo do Teams |
| Revogação | Desconectar apaga tokens; `invalid_grant` → `needs_reauth` |
| Mascaramento | E-mail, CPF, CNPJ, telefone, cartão (configurável; valores monetários opcional). Texto original fica no storage privado; UI/MCP/extração usam o mascarado |
| Prompt injection | Conteúdo é dado não confiável; trechos suspeitos sinalizados e excluídos da extração; envelope `<untrusted>` para modelos; nenhuma ferramenta executa ações a partir do conteúdo |
| Provedores de IA | Extração padrão é local. Provedores externos exigem `AI_EXTERNAL_PROVIDERS_ALLOWED=true` (decisão da organização) |
| Restrições do Teams | Nunca ativa gravação/transcrição; respeita bloqueios do admin (sem contornos) |

## LGPD
- Base legal e finalidade devem ser definidas pela organização (ex.: legítimo interesse para documentação de projetos) e comunicadas aos participantes.
- Minimização: só reuniões selecionadas; mascaramento por padrão.
- Direitos do titular: exclusão por reunião; exportação via banco (BACKLOG: tela de exportação).
- Nomes de participantes só quando vindos do Teams; nunca inferidos.

## Limitações
O mascaramento é heurístico (regex) — não substitui DLP corporativo nem revisão humana.
