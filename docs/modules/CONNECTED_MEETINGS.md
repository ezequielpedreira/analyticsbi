# Módulo Connected Meetings

Transforma reuniões do Teams (ou uploads manuais) em conhecimento estruturado, persistente e rastreável por projeto.

## Componentes → código
| Componente | Código |
|---|---|
| Microsoft Entra ID + OAuth PKCE | `src/lib/microsoft/oauth.ts` |
| Microsoft Graph API | `src/lib/microsoft/graph-client.ts`, `teams-graph.ts` |
| Microsoft Teams Connector | `src/lib/meetings/connector-service.ts` |
| Meeting Synchronization Service | `MeetingService.syncCalendar / checkTranscriptAvailability` |
| Transcript Processing Service | `src/lib/transcripts/parse.ts` + `MeetingService.importTeamsTranscript / processMeeting` |
| Meeting Classification Engine | `src/lib/discovery/classify.ts` |
| Discovery Engine | `src/lib/discovery/extract.ts` |
| Project Knowledge Engine | `src/lib/discovery/compare.ts` + `MeetingService.projectTimeline` |
| Background Job Queue | `src/lib/meetings/jobs.ts`, tabela `meeting_processing_jobs`, rota `/api/jobs/run` |
| Webhook Service | `src/lib/meetings/webhooks.ts`, rota `/api/webhooks/microsoft` |
| Teams MCP Server + MCP Client | `src/lib/mcp/server.ts`, rota `/api/mcp` (cliente = qualquer agente MCP) |

## Modos de sincronização
| Modo | Comportamento | Padrão |
|---|---|---|
| Manual | Usuário seleciona e autoriza cada importação | **sim (MVP)** |
| Semiautomático | Regras `suggest` marcam sugestões; usuário aprova | não |
| Automático | Regras `auto_import` importam; permissão revalidada antes de cada importação | não (desabilitado) |

Regras sem nenhum critério nunca casam — não existe "importar tudo".

## Pipeline (após autorização)
1. Metadados da reunião → 2. transcrição (VTT; fallback sem falantes) → 3. validação de formato → 4. parsing VTT/texto → 5. normalização → 6. timestamps preservados → 7. falantes só quando disponíveis → 8. detecção de dados sensíveis → 9. mascaramento → 10. segmentação → 11. vínculo segmento↔fonte (`transcript_segments`) → 12. classificação → 13. projeto sugerido → 14. Discovery → 15. artefatos + evidências → 16. revisão humana.

Passos 1–11 acontecem na **importação**; 12–16 só depois que o usuário revisa a transcrição e autoriza o processamento.

## Telas
Microsoft Teams Connection · Meeting Inbox · Meeting Details (split: transcrição | artefatos + revisão + referências) · Transcript Viewer · Meeting Intelligence (na tela de detalhes) · Meeting Comparison · Import Rules · Synchronization History · Integration Permissions · Servidor MCP.
