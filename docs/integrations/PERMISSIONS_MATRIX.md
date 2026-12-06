# Matriz de permissões — Microsoft Graph (Teams)

> Verificada na documentação oficial em **2026-12-06**. Fonte de verdade no código: `src/lib/microsoft/permissions.ts` (usada também pela tela *Integration Permissions*). Todos os endpoints usados são **v1.0**; nenhuma dependência de beta no MVP.

## Resumo de viabilidade

| Pergunta | Resposta |
|---|---|
| Dá para listar reuniões só com consentimento do usuário? | **Sim.** `Calendars.Read` + `OnlineMeetings.Read` (delegadas, sem admin). |
| Dá para ler transcrições com autenticação delegada? | **Sim, mas** `OnlineMeetingTranscript.Read.All` delegada **exige consentimento de administrador**. |
| Participante (não organizador) consegue ler a transcrição? | A doc de `callTranscript: get` diz que a API está disponível a usuários **do convite**. Na prática depende de políticas do tenant — o código **nunca presume** acesso e trata 403/404 por reunião. |
| Sincronização em lote (`getAllTranscripts`) funciona delegada? | **Não.** Só *application* (+ política de acesso do admin). Fica fora do MVP. |
| Webhooks funcionam com delegada? | Sim para `communications/onlineMeetings/{id}/transcripts` e `users/{id}/onlineMeetings/getAllTranscripts` (organizador). Phase 2B. |
| Admin pode bloquear tudo? | Sim: `403 GraphAccessToTranscriptsDisabled`. Sem contorno — o app apenas exibe "bloqueado pelo admin". |
| Custos | APIs de transcrição do Teams **não são mais medidas desde 25/08/2025**. |

## Matriz

| Funcionalidade | Endpoint | Versão | Permissão | Tipo | Admin consent | Limitações | Tipos de reunião | Fase |
|---|---|---|---|---|---|---|---|---|
| Identificar usuário, tenant e organização | `GET /me` + claims `tid`/`oid` do id_token | v1.0 | `User.Read`, `openid`, `profile` | Delegada | Não | Somente contas corporativas (`organizations`) | — | 1B (MVP) |
| Sessão persistente | `POST /oauth2/v2.0/token` (refresh) | v2.0 | `offline_access` | Delegada | Não | Refresh pode ser revogado por usuário/admin/acesso condicional | — | 1B (MVP) |
| Meeting Inbox | `GET /me/calendarView` | v1.0 | `Calendars.Read` | Delegada | Não | Organizador ou convidado; recorrências expandidas | Eventos de calendário | 1B (MVP) |
| Resolver onlineMeeting | `GET /me/onlineMeetings?$filter=JoinWebUrl eq '…'` | v1.0 | `OnlineMeetings.Read` | Delegada | Não | Aceita token do organizador **e** do convidado; `joinWebUrl` URL-encoded | Reuniões agendadas | 1B (MVP) |
| Listar transcrições | `GET /me/onlineMeetings/{id}/transcripts` | v1.0 | `OnlineMeetingTranscript.Read.All` | Delegada | **Sim** | Reunião não pode ter expirado; bloqueável pelo admin | Todas exceto live events; não suporta reuniões criadas via API sem evento | 1B (MVP) |
| Conteúdo da transcrição | `GET …/transcripts/{id}/content?$format=text/vtt` | v1.0 | `OnlineMeetingTranscript.Read.All` | Delegada | **Sim** | Se a atribuição de falante estiver desligada → `403 SpeakerAttributionNotAllowed`; fallback `Accept: application/vnd.microsoft.graph.transcript+text` (sem falantes). DOCX descontinuado | Todas exceto live events | 1B (MVP) |
| Webhook por reunião | `POST /subscriptions` `communications/onlineMeetings/{id}/transcripts` | v1.0 | `OnlineMeetingTranscript.Read.All` | Delegada | **Sim** | Sem canal privado; expiração > 1h exige `lifecycleNotificationUrl` | Agendadas | 2B |
| Webhook de todas as reuniões que o usuário organiza | `users/{userId}/onlineMeetings/getAllTranscripts` | v1.0 | `OnlineMeetingTranscript.Read.All` | Delegada | **Sim** | Só notifica se a subscription existir **antes** da transcrição começar | Agendadas (organizador) | 2B |
| Sync em lote com delta | `GET /users/{id}/onlineMeetings/getAllTranscripts(meetingOrganizerUserId=…)` | v1.0 | `OnlineMeetingTranscript.Read.All` | **Aplicação** | Sim + política de acesso | Sem suporte delegado; tokens de paginação podem reiniciar e gerar duplicatas | Agendadas (organizador) | Futuro |
| Resource-Specific Consent | `GET /users/{id}/onlineMeetings/{id}/transcripts` | v1.0 | `OnlineMeetingTranscript.Read.Chat` | RSC (app) | Não (instalação no chat) | Exige app Teams instalado no chat da reunião; só reuniões agendadas de chat privado | Chat privado agendado | Futuro |

## Permissões que o app solicita

- **Etapa 1 (conectar):** `openid profile offline_access User.Read Calendars.Read OnlineMeetings.Read` — o próprio usuário consente.
- **Etapa 2 (incremental, "Solicitar acesso a transcrições"):** `OnlineMeetingTranscript.Read.All` — exige admin consent.
- **Nunca solicitadas no MVP:** permissões de aplicação, `OnlineMeetingTranscript.Read.Chat`, `OnlineMeetingArtifact.Read.All`, `*.ReadWrite*`.

## Referências
- https://learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts
- https://learn.microsoft.com/en-us/graph/api/onlinemeeting-getalltranscripts
- https://learn.microsoft.com/en-us/graph/api/calltranscript-get
- https://learn.microsoft.com/en-us/graph/api/onlinemeeting-get
- https://learn.microsoft.com/en-us/graph/teams-changenotifications-callrecording-and-calltranscript
- https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/meeting-transcripts/overview-transcripts
- https://learn.microsoft.com/en-us/graph/permissions-reference
