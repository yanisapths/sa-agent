-- Per-feature delivery metrics for ROI. Run in the Supabase SQL editor.
-- `/chat` writes `feature_turns` on its own. Baselines, gate outcomes, and the
-- ship date come from the human through `/v1/features`.

create table if not exists public.features (
  id text primary key,
  user_id text not null,
  product_id text,
  -- Jira key when the client sends one, otherwise the first thread id.
  feature_key text not null,
  title text,
  -- `manual` rows are the as-is control group of the pilot.
  mode text not null default 'agent',
  status text not null default 'active',
  -- Engineer hours the as-is process takes, estimated before work starts.
  baseline_hours numeric,
  -- Engineer hours actually spent, reported by the human at ship.
  actual_hours numeric,
  escaped_defects integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  shipped_at timestamptz,
  unique (user_id, feature_key),
  constraint features_mode_check check (mode in ('agent', 'manual')),
  constraint features_status_check check (status in ('active', 'shipped', 'abandoned'))
);

-- One row per user-visible `/chat` turn, including its HITL resumes.
create table if not exists public.feature_turns (
  id text primary key,
  feature_id text not null references public.features (id) on delete cascade,
  user_id text not null,
  thread_id text not null,
  phase text,
  status text not null,
  started_at timestamptz not null,
  finished_at timestamptz not null,
  -- Graph time only. `wait_ms` is the time spent paused on a human decision.
  execution_ms integer not null,
  wait_ms integer not null,
  model text,
  calls integer not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric,
  cost_estimated boolean not null default false,
  approvals integer not null default 0,
  edits integer not null default 0,
  rejections integer not null default 0,
  error text,
  constraint feature_turns_status_check check (status in ('complete', 'error'))
);

-- The human gate between phases. `rework` sends the artifact back.
create table if not exists public.feature_gates (
  id text primary key,
  feature_id text not null references public.features (id) on delete cascade,
  user_id text not null,
  phase text not null,
  outcome text not null,
  note text,
  created_at timestamptz not null default now(),
  constraint feature_gates_outcome_check check (outcome in ('approved', 'rework'))
);

create index if not exists features_user_updated_idx on public.features (user_id, updated_at desc);
create index if not exists feature_turns_feature_idx on public.feature_turns (feature_id, started_at);
create index if not exists feature_turns_user_thread_idx on public.feature_turns (user_id, thread_id, finished_at desc);
create index if not exists feature_gates_feature_idx on public.feature_gates (feature_id, created_at);

alter table public.features enable row level security;
alter table public.feature_turns enable row level security;
alter table public.feature_gates enable row level security;

-- Backend uses the service role key, which bypasses RLS.
-- These policies apply if the anon/authenticated keys are used.
drop policy if exists "features_owner" on public.features;
create policy "features_owner" on public.features
  for all
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

drop policy if exists "feature_turns_owner" on public.feature_turns;
create policy "feature_turns_owner" on public.feature_turns
  for all
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

drop policy if exists "feature_gates_owner" on public.feature_gates;
create policy "feature_gates_owner" on public.feature_gates
  for all
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);
