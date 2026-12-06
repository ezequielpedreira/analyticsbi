# Avaliação da extração de reuniões

## Situação atual (2026-12-06)
- Avaliado apenas com **dados sintéticos** (`tests/fixtures.ts`). Nenhuma transcrição real foi usada.
- Suíte: 61 testes automatizados (Vitest) passando.

| Caso sintético | Resultado |
|---|---|
| Reunião 1 (6 falas, 1 injeção) | 2 requisitos, 1 decisão, 1 regra de negócio, 1 tarefa (owner + prazo corretos); trecho injetado sinalizado e sem artefato; e-mail mascarado |
| Reunião 2 vs 1 | Detectados: requisito alterado, decisão substituída/conflitante, mudança de responsável, mudança de prazo, novo impedimento |
| Sem falantes | Nenhum falante inventado |

## Métricas a medir na validação real (Phase 3)
| Métrica | Como |
|---|---|
| Precisão/recall por tipo de artefato | 10–20 reuniões anotadas manualmente |
| Taxa de edição/rejeição na revisão | `review_status` dos artefatos |
| Acerto da classificação de projeto | confirmações vs rejeições em `meeting_project_links` |
| Confiabilidade da sincronização | `integration_sync_runs` (status, erros por código) |
| Tempo economizado | tempo de documentação manual vs revisão no app |
| Custo | chamadas Graph por sync; custo de LLM se habilitado |

## Plano de validação real (checklist)
- [ ] Registrar app no Entra ID do tenant autorizado (ver `docs/integrations/MICROSOFT_TEAMS.md`).
- [ ] Obter admin consent para `OnlineMeetingTranscript.Read.All`.
- [ ] Confirmar com o admin que o acesso às transcrições via Graph está habilitado.
- [ ] Conectar a conta e sincronizar 14 dias.
- [ ] Testar: reunião organizada com transcrição; reunião como participante; reunião sem transcrição; reunião de outro tenant; atribuição de falante desligada (se possível).
- [ ] Importar 3 reuniões do mesmo projeto, processar e anotar acertos/erros.
- [ ] Revogar o app em myapps.microsoft.com e verificar `needs_reauth`.
- [ ] Registrar resultados nesta página.

**A integração só será considerada validada após esse checklist em tenant real.**
