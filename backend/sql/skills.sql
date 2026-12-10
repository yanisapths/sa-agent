-- User-scoped skills, system connector catalog, and chat-agent skill assignments.
-- Run after products.sql. Every statement is idempotent.

-- System connector catalog (Atlassian seeded below).
create table if not exists public.connectors (
  id text primary key,                              -- con_<12 hex>
  name text not null,
  type text not null unique,                        -- e.g. atlassian
  icon text not null default '',
  is_user_addable boolean not null default false,
  config_schema jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.connectors enable row level security;

drop policy if exists "connectors_read" on public.connectors;
create policy "connectors_read" on public.connectors
  for select
  using (true);

-- User skill library. name becomes the slash command token.
create table if not exists public.skills (
  id text primary key,                              -- skl_<12 hex>
  user_id text not null,
  name text not null,
  description text not null,
  prompt text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name),
  constraint skills_name_format
    check (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  constraint skills_description_min
    check (char_length(description) >= 10),
  constraint skills_prompt_nonempty
    check (char_length(prompt) > 0)
);

create index if not exists skills_user_id_idx on public.skills (user_id);
create index if not exists skills_user_name_idx on public.skills (user_id, name);

alter table public.skills enable row level security;

drop policy if exists "skills_owner" on public.skills;
create policy "skills_owner" on public.skills
  for all
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

-- Optional links from skills to catalog connectors.
create table if not exists public.skill_connectors (
  skill_id text not null references public.skills (id) on delete cascade,
  connector_id text not null references public.connectors (id) on delete cascade,
  primary key (skill_id, connector_id)
);

create index if not exists skill_connectors_connector_idx
  on public.skill_connectors (connector_id);

alter table public.skill_connectors enable row level security;

drop policy if exists "skill_connectors_owner" on public.skill_connectors;
create policy "skill_connectors_owner" on public.skill_connectors
  for all
  using (
    exists (
      select 1 from public.skills s
      where s.id = skill_id and s.user_id = auth.uid()::text
    )
  )
  with check (
    exists (
      select 1 from public.skills s
      where s.id = skill_id and s.user_id = auth.uid()::text
    )
  );

-- One default chat agent per user. Skills assign to this agent and apply across products.
create table if not exists public.agents (
  id text primary key,                              -- agt_<12 hex>
  user_id text not null,
  name text not null default 'Chat Assistant',
  kind text not null default 'chat',
  created_at timestamptz not null default now(),
  unique (user_id, kind),
  constraint agents_kind_check check (kind in ('chat'))
);

create index if not exists agents_user_id_idx on public.agents (user_id);

alter table public.agents enable row level security;

drop policy if exists "agents_owner" on public.agents;
create policy "agents_owner" on public.agents
  for all
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

create table if not exists public.agent_skills (
  agent_id text not null references public.agents (id) on delete cascade,
  skill_id text not null references public.skills (id) on delete cascade,
  assigned_at timestamptz not null default now(),
  primary key (agent_id, skill_id)
);

create index if not exists agent_skills_skill_idx on public.agent_skills (skill_id);

alter table public.agent_skills enable row level security;

drop policy if exists "agent_skills_owner" on public.agent_skills;
create policy "agent_skills_owner" on public.agent_skills
  for all
  using (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.user_id = auth.uid()::text
    )
  )
  with check (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.user_id = auth.uid()::text
    )
  );

-- Seed Atlassian connector (stable id for FE links).
insert into public.connectors (id, name, type, icon, is_user_addable, config_schema)
values (
  'con_atlassian01',
  'Atlassian',
  'atlassian',
  '/assets/connectors/atlassian.svg',
  false,
  '{}'::jsonb
)
on conflict (type) do nothing;

notify pgrst, 'reload schema';

-- Rollback:
--   drop table if exists public.agent_skills;
--   drop table if exists public.agents;
--   drop table if exists public.skill_connectors;
--   drop table if exists public.skills;
--   drop table if exists public.connectors;
