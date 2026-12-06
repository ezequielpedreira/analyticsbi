# Development Status — 2026-12-06

| Área | Status |
|---|---|
| Viabilidade + matriz de permissões (docs oficiais) | ✅ |
| Scaffold Next.js + Supabase, migrations com RLS | ✅ |
| Conector Microsoft (OAuth PKCE, cofre, status, renovação, desconexão) | ✅ (não validado em tenant real) |
| Meeting Inbox + sync de calendário + verificação de transcrição | ✅ |
| Importação manual autorizada + dedupe | ✅ |
| Upload manual (Phase 1A) | ✅ |
| Pipeline VTT/texto, mascaramento, prompt injection | ✅ |
| Discovery, classificação, comparação, timeline | ✅ heurístico |
| Servidor MCP (15 ferramentas) | ✅ |
| Regras (manual/semi/automático), fila, webhook endpoint | ✅ |
| Subscriptions Graph (criação/renovação) | ⏳ Phase 2B |
| Testes | ✅ 61 passando (dados sintéticos) · build ✅ · typecheck ✅ |
| Validação em tenant real | ❌ pendente — exige app no Entra ID + admin consent |

## Próximo passo
Configurar app no Entra ID e seguir o checklist em `docs/evaluations/MEETING_EXTRACTION_EVALUATION.md`.
