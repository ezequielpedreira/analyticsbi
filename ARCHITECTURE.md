# Arquitetura

```
 Usuário ──► Next.js (telas + Server Actions) ──┐
                                                ├─► Serviços de domínio ──► Store (Supabase/RLS | Memory)
 Agente IA ──► /api/mcp (Streamable HTTP) ──────┤     │
 Graph ──► /api/webhooks/microsoft ─► fila ─────┤     ├─► ConnectorService ─► OAuth (Entra ID, PKCE) + TokenVault
 Cron ──► /api/jobs/run (worker) ───────────────┘     ├─► TeamsGraph ─► GraphClient ─► graph.microsoft.com/v1.0
                                                      └─► Transcripts ─► Discovery/Classify/Compare
```

## Princípios
- **Graph ≠ MCP.** A integração com o Graph (`src/lib/microsoft`) é usada pelos serviços; o MCP é só uma interface de ferramentas sobre esses serviços.
- **Backend independe do agente.** Sync, importação, webhooks e jobs funcionam sem sessão de IA.
- **MCP não é autorização.** OAuth delegado + validação no backend + RLS.
- **Store escopado.** Toda função de persistência recebe `AuthContext` e filtra por `workspace_id`/`user_id`.

## Componentes
Microsoft Entra ID · OAuth 2.0 Authorization Code + PKCE · Microsoft Graph API · Microsoft Teams Connector · Microsoft Teams MCP Server · MCP Client (agentes externos / Copilot) · Meeting Synchronization Service · Transcript Processing Service · Meeting Classification Engine · Discovery Engine · Project Knowledge Engine · Background Job Queue · Webhook Service. Detalhes: `docs/modules/CONNECTED_MEETINGS.md`.

## Fluxos principais
1. **Conexão:** `/connect` → Entra ID → `/callback` → `completeConnect` (state único, PKCE, id_token) → tokens no cofre.
2. **Inbox:** `syncCalendar` (calendarView paginado) → upsert idempotente por `external_event_id` → classificação sugerida.
3. **Importação manual:** consentimento → resolve onlineMeeting → lista transcrições → conteúdo VTT → dedupe SHA-256 → mascara/segmenta.
4. **Processamento:** autorização → Discovery → artefatos + evidências → comparação com o projeto → revisão humana.
5. **Webhook (2B):** validação → clientState → dedupe → job → reconciliação via polling controlado.

## Decisões
| Decisão | Motivo |
|---|---|
| Delegado primeiro | Validação pessoal sem permissões de aplicação; menor privilégio |
| Escopo de transcrição incremental | Exige admin consent; o resto funciona sem ele |
| Extração heurística local | Nenhum dado sai do backend sem autorização da organização |
| MCP stateless por requisição | Isolamento por usuário; sem sessão compartilhada |
| Server Actions na UI | Proteção de origem nativa; menos superfície de API |
