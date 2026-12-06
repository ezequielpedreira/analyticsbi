# Meeting Intelligence

## Discovery Engine (extração)
- Implementação atual: **heurística local** (`heuristic-local`) com padrões PT-BR/EN. Nenhum dado sai do backend.
- Tipos: `requirement`, `business_rule`, `decision`, `action_item`, `indicator`, `data_source`, `blocker`, `summary`.
- Cada artefato tem **evidência**: segmento, trecho literal (mascarado), timestamp e falante (se existir).
- Responsável de tarefa só é atribuído com base explícita (nome + "fica com/vai…", ou o próprio falante em "eu vou…"). Sem base → `null`.
- Resumo é derivado apenas dos artefatos extraídos (não introduz fatos).
- Segmentos sinalizados como prompt injection **não geram artefatos**.
- Interface `ExtractionProvider` permite plugar um LLM. Provedores `external: true` só rodam se `AI_EXTERNAL_PROVIDERS_ALLOWED=true` (autorização da organização).

## Classificação de projeto
Sinais: título × nome do projeto (peso 3), palavras-chave (2), termos na transcrição, tecnologias, similaridade de cosseno (bag-of-words), histórico de correções (+2 confirmado / −3 rejeitado).
Saída: projeto sugerido, justificativa, confiança, alternativas. **Ambíguo** se confiança < 0,55 ou margem < 15% → sem sugestão principal. Nunca confirma sozinho.

## Cross-Meeting Intelligence
Compara a reunião nova com artefatos de reuniões anteriores **confirmadas no mesmo projeto**. Casamento: mesmo tipo + (chave igual ou coeficiente de sobreposição de assunto ≥ 0,5).

| Mudança | Regra |
|---|---|
| Novo / alterado / cancelado requisito | sem par / conteúdo diferente / termos de cancelamento |
| Regra de negócio alterada | conteúdo diferente |
| Decisão substituída / conflitante | diferente; **conflitante** se a anterior estava aprovada |
| Pendência resolvida | termos "concluído/feito/entregue…" |
| Novo impedimento, indicador, fonte de dados | sem par |
| Mudança de responsável / prazo | owner/due diferentes |
| Mudança de escopo | menção a "escopo" |

Cada evento: artefato, valor anterior, novo valor, reunião de origem (e anterior), trecho de evidência, timestamp, data de identificação, status de aprovação (**sempre `pending`**). Nada aprovado é sobrescrito.

## Timeline e Copilot
- Timeline por projeto: reuniões confirmadas, resumo, contagem de artefatos e mudanças com aprovação.
- AI Project Copilot: consome o servidor MCP. Perguntas como "o que mudou desde a última reunião?" → `get_project_meeting_history` + `compare_project_meetings`; toda resposta factual cita `ref`; sem evidência → dizer explicitamente.

## Limitações
Heurística depende de vocabulário; sinônimos e frases implícitas escapam. Ver `docs/evaluations/MEETING_EXTRACTION_EVALUATION.md`.
