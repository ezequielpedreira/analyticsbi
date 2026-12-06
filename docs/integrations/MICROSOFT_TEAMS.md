# Microsoft Teams Connector

Conecta a conta corporativa do usuário e importa **somente** reuniões e transcrições autorizadas. Nunca ativa gravação/transcrição e nunca contorna restrições administrativas.

## Fluxo

1. **Conectar** (`/api/integrations/microsoft/connect`) → OAuth 2.0 Authorization Code + PKCE (S256), tenant `organizations`.
2. **Callback** valida `state` (uso único, TTL 10 min, mesmo usuário/workspace), troca o código, valida `aud`/`tid`/`oid` do id_token e grava tokens **criptografados** (AES-256-GCM) no cofre.
3. **Sincronizar calendário** → Meeting Inbox (só metadados).
4. **Verificar transcrição** por reunião → `available | none | permission_required | disabled_by_admin | expired | not_online`.
5. **Importar** (seleção + checkbox de consentimento) → baixa VTT, deduplica por SHA-256, mascara, segmenta.
6. **Revisar e autorizar processamento** → Discovery Engine → artefatos com evidência → revisão humana.

## Configuração no Microsoft Entra ID (passo a passo)

1. Acesse **https://entra.microsoft.com** → *Identity* → *Applications* → *App registrations* → **New registration**.
2. **Name:** `Analytics OS`. **Supported account types:** *Accounts in any organizational directory (Multitenant)* — ou *Single tenant* para validação pessoal.
3. **Redirect URI:** plataforma **Web**, `https://SEU_DOMINIO/api/integrations/microsoft/callback` (em dev: `http://localhost:3000/api/integrations/microsoft/callback`). → *Register*.
4. Copie **Application (client) ID** → `MICROSOFT_CLIENT_ID`.
5. *Certificates & secrets* → **New client secret** (validade curta, ex.: 6 meses) → copie o *Value* → `MICROSOFT_CLIENT_SECRET`. Guarde em cofre; nunca no repositório.
6. *API permissions* → **Add a permission** → *Microsoft Graph* → **Delegated permissions** → marque:
   - `User.Read`, `Calendars.Read`, `OnlineMeetings.Read`, `offline_access`, `openid`, `profile`
   - `OnlineMeetingTranscript.Read.All` (somente se for importar transcrições)
   - **Não** adicione *Application permissions*.
7. *Authentication* → confirme o redirect URI; deixe *Allow public client flows* = **No** (cliente confidencial).
8. Gere a chave do cofre: `openssl rand -base64 32` → `TOKEN_ENCRYPTION_KEY`.

### Consentimento administrativo (necessário para transcrições)

`OnlineMeetingTranscript.Read.All` (delegada) exige consentimento de administrador. Opções:

- **No portal:** o admin abre o app em *Enterprise applications* (ou *App registrations* → *API permissions*) e clica **Grant admin consent for <tenant>**.
- **Por URL:** com a conta conectada, abra `/api/integrations/microsoft/admin-consent` — retorna a URL `https://login.microsoftonline.com/{tenant}/v2.0/adminconsent?client_id=…&scope=https://graph.microsoft.com/OnlineMeetingTranscript.Read.All&redirect_uri=…` para enviar ao admin.
- Depois do consentimento, o usuário clica **Solicitar acesso a transcrições** para obter um token com o novo escopo.

Também confirme com o admin do Teams que o **acesso às transcrições via Graph** não está desabilitado (caso contrário: `GraphAccessToTranscriptsDisabled`).

## Desconectar e revogar
- **Desconectar** apaga tokens imediatamente; opcionalmente apaga transcrições/artefatos importados.
- A revogação do consentimento no lado Microsoft é feita pelo usuário em https://myapps.microsoft.com ou pelo admin no Entra ID (*Enterprise applications → Analytics OS → Delete / Revoke*). Um `invalid_grant` posterior marca a conexão como `needs_reauth`.

## Limitações conhecidas
- Participar de uma reunião **não** garante acesso à transcrição.
- Live events e reuniões criadas via API sem evento de calendário não são suportados.
- Reuniões de outros tenants (convidado externo) normalmente não resolvem `onlineMeeting` → `not_online`.
- Com atribuição de falante desativada, a transcrição vem **sem falantes**; o app nunca os infere.
- Reuniões expiradas não retornam transcrição.

## Status de validação
**Não validado em tenant real.** Toda a cobertura atual usa dados sintéticos e um IdP/Graph simulado nos testes. Ver `docs/evaluations/MEETING_EXTRACTION_EVALUATION.md` → *Plano de validação real*.
