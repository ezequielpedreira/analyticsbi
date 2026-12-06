-- Analytics OS — módulo Connected Meetings
-- Convenções: workspace_id (Analytics OS), user_id (dono), ms_tenant_id (tenant Microsoft Entra),
-- external_* (IDs do Graph), version (concorrência otimista), retention_until (política de retenção).

-- ---------------------------------------------------------------------------
-- Cofre de tokens: schema privado, SEM acesso para anon/authenticated.
-- Tokens ficam criptografados na aplicação (AES-256-GCM) e separados do conteúdo das reuniões.
-- ---------------------------------------------------------------------------
create schema if not exists vault_private;
revoke all on schema vault_private from public, anon, authenticated;

create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('microsoft')),
  ms_tenant_id text,
  ms_user_id text,                 -- object id (oid) do usuário no Entra
  ms_user_principal_name text,
  ms_display_name text,
  status text not null default 'pending'
    check (status in ('pending','connected','needs_reauth','revoked','error','disconnected')),
  granted_scopes text[] not null default '{}',
  last_sync_at timestamptz,
  last_error text,
  sync_mode text not null default 'manual' check (sync_mode in ('manual','semi_automatic','automatic')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, provider)
);

create table vault_private.integration_tokens (
  connection_id uuid primary key references public.integration_connections(id) on delete cascade,
  ciphertext text not null,        -- base64(iv | authTag | ciphertext)
  key_version int not null default 1,
  access_expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

-- Estado efêmero do OAuth (state + PKCE verifier), consumido uma única vez
create table vault_private.oauth_states (
  state text primary key,
  workspace_id uuid not null,
  user_id uuid not null,
  code_verifier_cipher text not null,
  requested_scopes text[] not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table public.integration_permissions (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null,
  permission_type text not null check (permission_type in ('delegated','application','rsc')),
  admin_consent_required boolean not null,
  granted boolean not null,
  checked_at timestamptz not null default now(),
  unique (connection_id, scope)
);

create table public.integration_sync_runs (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('initial','incremental','manual_import','reconciliation','webhook')),
  status text not null default 'running' check (status in ('running','succeeded','partial','failed')),
  window_start timestamptz,
  window_end timestamptz,
  items_seen int not null default 0,
  items_upserted int not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.integration_sync_errors (
  id uuid primary key default gen_random_uuid(),
  sync_run_id uuid references public.integration_sync_runs(id) on delete cascade,
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  code text not null,              -- ex.: GraphAccessToTranscriptsDisabled, SpeakerAttributionNotAllowed, 429
  message text not null,
  external_ref text,
  retryable boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.meeting_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('manual_upload','microsoft_teams')),
  connection_id uuid references public.integration_connections(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid not null references public.meeting_sources(id) on delete cascade,
  ms_tenant_id text,
  external_event_id text,          -- id do evento de calendário
  external_online_meeting_id text, -- id do onlineMeeting (resolvido via joinWebUrl)
  join_web_url text,
  title text not null,
  starts_at timestamptz,
  ends_at timestamptz,
  organizer_name text,
  organizer_email text,
  user_role text not null default 'unknown' check (user_role in ('organizer','attendee','unknown')),
  is_recurring boolean not null default false,
  suggested_project_id uuid references public.projects(id) on delete set null,
  transcript_availability text not null default 'unknown'
    check (transcript_availability in ('unknown','available','none','permission_required','disabled_by_admin','expired','not_online')),
  import_status text not null default 'not_imported'
    check (import_status in ('not_imported','pending','imported','failed','skipped')),
  processing_status text not null default 'idle'
    check (processing_status in ('idle','queued','processing','awaiting_review','reviewed','failed')),
  ai_processing_authorized boolean not null default false,
  last_synced_at timestamptz,
  retention_until timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, external_event_id)
);

create table public.meeting_participants (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  display_name text,
  email text,
  role text not null default 'attendee' check (role in ('organizer','attendee','presenter')),
  unique (meeting_id, email)
);

create table public.meeting_transcripts (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  external_transcript_id text,
  content_format text not null check (content_format in ('text/vtt','application/vnd.microsoft.graph.transcript+text','text/plain')),
  speaker_attributed boolean not null default false,
  content_sha256 text not null,    -- deduplicação
  storage_path text,               -- bucket privado "transcripts"
  masked boolean not null default false,
  injection_flags int not null default 0,
  created_external_at timestamptz,
  imported_at timestamptz not null default now(),
  retention_until timestamptz,
  version int not null default 1,
  unique (meeting_id, external_transcript_id),
  unique (meeting_id, content_sha256)
);

create table public.transcript_segments (
  id uuid primary key default gen_random_uuid(),
  transcript_id uuid not null references public.meeting_transcripts(id) on delete cascade,
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  seq int not null,
  start_ms int,
  end_ms int,
  speaker text,                    -- null quando não disponível: nunca inventado
  text text not null,
  masked_text text not null,
  suspicious_instruction boolean not null default false,
  unique (transcript_id, seq)
);

create table public.meeting_import_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  enabled boolean not null default false,   -- automático desabilitado por padrão
  mode text not null default 'suggest' check (mode in ('suggest','auto_import')),
  keyword text,
  project_id uuid references public.projects(id) on delete set null,
  organizer_emails text[] not null default '{}',
  recurring_only boolean not null default false,
  window_start timestamptz,
  window_end timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.meeting_project_links (
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  status text not null check (status in ('suggested','confirmed','rejected')),
  confidence numeric(4,3),
  rationale text,
  decided_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (meeting_id, project_id)
);

create table public.meeting_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  meeting_id uuid references public.meetings(id) on delete cascade,
  kind text not null check (kind in ('import_transcript','process_transcript','sync_calendar','renew_subscription','reconcile')),
  idempotency_key text not null unique,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','dead')),
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  last_error text,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.meeting_processing_jobs (status, run_after);

create table public.meeting_artifacts (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  kind text not null check (kind in ('requirement','business_rule','decision','action_item','indicator','data_source','blocker','summary')),
  artifact_key text not null,      -- chave normalizada usada para comparar reuniões
  content text not null,
  owner text,
  due_date date,
  confidence numeric(4,3) not null,
  review_status text not null default 'pending' check (review_status in ('pending','approved','edited','rejected')),
  reviewed_by uuid references auth.users(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.meeting_evidence (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references public.meeting_artifacts(id) on delete cascade,
  segment_id uuid not null references public.transcript_segments(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  quote text not null,
  start_ms int
);

-- Visões especializadas sobre meeting_artifacts (mantém uma única fonte de verdade)
create view public.meeting_decisions with (security_invoker = true) as
  select * from public.meeting_artifacts where kind = 'decision';
create view public.meeting_action_items with (security_invoker = true) as
  select * from public.meeting_artifacts where kind = 'action_item';

create table public.meeting_change_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  change_type text not null,
  artifact_kind text not null,
  artifact_key text not null,
  previous_value text,
  proposed_value text,
  source_meeting_id uuid not null references public.meetings(id) on delete cascade,
  previous_meeting_id uuid references public.meetings(id) on delete set null,
  evidence_quote text,
  evidence_start_ms int,
  approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected')),
  identified_at timestamptz not null default now()
);

create table public.webhook_subscriptions (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  external_subscription_id text unique,
  resource text not null,
  client_state_hash text not null,  -- hash SHA-256 do clientState (segredo não fica em claro)
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active','expired','removed','reauthorization_required')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.webhook_notifications_seen (
  dedupe_key text primary key,
  received_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid,
  user_id uuid,
  actor text not null,              -- 'user' | 'mcp' | 'system' | 'webhook'
  action text not null,
  target_type text,
  target_id text,
  outcome text not null check (outcome in ('allowed','denied','error')),
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_logs (workspace_id, created_at desc);

-- Chaves de API do servidor MCP (hash), por usuário + workspace
create table public.mcp_api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  key_hash text not null unique,
  label text not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- RLS: usuário só vê o que é dele dentro de workspaces onde é membro.
-- O backend (service role) revalida identidade/tenant/workspace antes de cada operação.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'integration_connections','integration_permissions','integration_sync_runs','integration_sync_errors',
    'meeting_sources','meetings','meeting_transcripts','meeting_import_rules','meeting_processing_jobs','webhook_subscriptions','mcp_api_keys'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (user_id = auth.uid() and public.is_workspace_member(workspace_id))', t || '_owner_select', t);
  end loop;
  foreach t in array array['meeting_participants','transcript_segments','meeting_project_links','meeting_artifacts','meeting_evidence','meeting_change_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (public.is_workspace_member(workspace_id))', t || '_member_select', t);
  end loop;
end $$;

-- Regras de importação editáveis pelo dono
create policy import_rules_owner_write on public.meeting_import_rules for all
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id))
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));

-- Revisão humana de artefatos e mudanças
create policy artifacts_review on public.meeting_artifacts for update
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy changes_review on public.meeting_change_events for update
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

alter table public.audit_logs enable row level security;
create policy audit_admin_select on public.audit_logs for select using (public.is_workspace_admin(workspace_id));
alter table public.webhook_notifications_seen enable row level security; -- sem policies: só service role

-- ---------------------------------------------------------------------------
-- Acesso ao cofre apenas via funções SECURITY DEFINER executáveis pelo service_role.
-- ---------------------------------------------------------------------------
create or replace function public.vault_save_tokens(p_connection uuid, p_cipher text, p_expires timestamptz)
returns void language sql security definer set search_path = vault_private, public as $$
  insert into vault_private.integration_tokens (connection_id, ciphertext, access_expires_at, updated_at)
  values (p_connection, p_cipher, p_expires, now())
  on conflict (connection_id) do update set ciphertext = excluded.ciphertext, access_expires_at = excluded.access_expires_at, updated_at = now();
$$;
create or replace function public.vault_get_tokens(p_connection uuid)
returns table (ciphertext text, access_expires_at timestamptz) language sql security definer set search_path = vault_private, public as $$
  select ciphertext, access_expires_at from vault_private.integration_tokens where connection_id = p_connection;
$$;
create or replace function public.vault_delete_tokens(p_connection uuid)
returns void language sql security definer set search_path = vault_private, public as $$
  delete from vault_private.integration_tokens where connection_id = p_connection;
$$;
create or replace function public.vault_save_oauth_state(p_state text, p_ws uuid, p_user uuid, p_verifier text, p_scopes text[], p_expires timestamptz)
returns void language sql security definer set search_path = vault_private, public as $$
  delete from vault_private.oauth_states where expires_at < now();
  insert into vault_private.oauth_states (state, workspace_id, user_id, code_verifier_cipher, requested_scopes, expires_at)
  values (p_state, p_ws, p_user, p_verifier, p_scopes, p_expires);
$$;
create or replace function public.vault_consume_oauth_state(p_state text)
returns table (workspace_id uuid, user_id uuid, code_verifier_cipher text, requested_scopes text[], expires_at timestamptz)
language sql security definer set search_path = vault_private, public as $$
  delete from vault_private.oauth_states where state = p_state
  returning workspace_id, user_id, code_verifier_cipher, requested_scopes, expires_at;
$$;
do $$
declare f text;
begin
  foreach f in array array['vault_save_tokens(uuid,text,timestamptz)','vault_get_tokens(uuid)','vault_delete_tokens(uuid)',
    'vault_save_oauth_state(text,uuid,uuid,text,text[],timestamptz)','vault_consume_oauth_state(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Storage privado para transcrições
insert into storage.buckets (id, name, public) values ('transcripts', 'transcripts', false)
  on conflict (id) do nothing;
