# Segurança

Resumo — detalhes em `docs/security/TRANSCRIPT_PRIVACY.md`.

- **Autenticação:** Supabase Auth (link mágico) na UI; chave `aos_…` (hash SHA-256) no MCP; OAuth 2.0 + PKCE delegado com a Microsoft.
- **Autorização:** backend valida usuário + workspace em toda operação; RLS no Postgres; MCP vinculado à identidade da chave.
- **Segredos:** `.env` fora do git; `TOKEN_ENCRYPTION_KEY` obrigatório em produção; tokens AES-256-GCM em schema privado.
- **Entrada não confiável:** transcrições, webhooks e parâmetros MCP (zod). Cursores e URLs restritos ao host do Graph.
- **Webhooks:** validationToken, clientState comparado por hash em tempo constante, deduplicação, processamento assíncrono.
- **Cabeçalhos:** `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`.
- **Auditoria:** `audit_logs` para ações de usuário, sistema, webhook e MCP (incluindo negações).
- **Rate limit:** MCP por usuário+ferramenta; Graph com backoff respeitando `Retry-After`.

## Reportar vulnerabilidades
Abra uma issue privada / contate o mantenedor. Não inclua dados reais de reuniões.
