-- Per-user request windows. Run in the Supabase SQL editor.
-- Service role only: RLS is on and there are no policies, so anon and
-- authenticated clients cannot read or write the table. The backend calls
-- rate_limit_hit with the service-role key, which bypasses RLS.

create table if not exists public.rate_limit_hits (
  user_id text not null,
  window_start timestamptz not null,
  hits int not null,
  primary key (user_id, window_start)
);

alter table public.rate_limit_hits enable row level security;

create or replace function public.rate_limit_hit(
  p_user_id text,
  p_limit int,
  p_window_seconds int
)
returns table (allowed boolean, retry_after int)
language plpgsql
as $$
declare
  v_window timestamptz;
  v_hits int;
  v_retry int;
begin
  if p_window_seconds < 1 then
    raise exception 'p_window_seconds must be positive';
  end if;

  -- Fixed windows. A burst can reach 2x at a boundary; that is acceptable.
  v_window := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.rate_limit_hits (user_id, window_start, hits)
  values (p_user_id, v_window, 1)
  on conflict (user_id, window_start)
  do update set hits = rate_limit_hits.hits + 1
  returning hits into v_hits;

  -- Drop this user's closed windows so the table stays bounded without a cron job.
  -- A request that straddles the boundary can leave the previous window until
  -- the next call, so an active user holds at most two rows.
  delete from public.rate_limit_hits
  where user_id = p_user_id
    and window_start < v_window;

  v_retry := greatest(
    p_window_seconds - floor(extract(epoch from (now() - v_window)))::int,
    1
  );

  return query select (v_hits <= p_limit), v_retry;
end;
$$;

notify pgrst, 'reload schema';

-- Rollback:
--   drop function if exists public.rate_limit_hit(text, int, int);
--   drop table if exists public.rate_limit_hits;
