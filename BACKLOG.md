# Backlog

## Phase 2B
- [ ] Criar/renovar subscriptions (`communications/onlineMeetings/{id}/transcripts`) a partir de reuniões futuras do Inbox; `lifecycleNotificationUrl`.
- [ ] Job agendado de sync incremental + reconciliação diária.
- [ ] Revalidar `tenantId` da notificação contra a conexão no worker.

## Segurança / privacidade
- [ ] Job de expurgo por `retention_until` (transcrições e storage).
- [ ] Rotação de `TOKEN_ENCRYPTION_KEY` (campo `key_version` já existe).
- [ ] Rate limit distribuído (Redis/Upstash) para MCP.
- [ ] OAuth 2.1 para o servidor MCP (substituir chaves de API).
- [ ] Tela de revogação/listagem de chaves MCP.
- [ ] Exportação de dados do titular (LGPD).

## Inteligência
- [ ] Provedor LLM opcional (`ExtractionProvider`) com envelope `<untrusted>` e configuração por organização.
- [ ] Embeddings para similaridade semântica na classificação/comparação.
- [ ] Aplicar mudanças aprovadas a um "estado atual do projeto" versionado.
- [ ] AI Project Copilot na UI (hoje via MCP).
- [ ] Integração com o Analytics Knowledge Graph.

## Integrações
- [ ] RSC (`OnlineMeetingTranscript.Read.Chat`) com app Teams instalável.
- [ ] Phase 4: Fabric / Power BI.
