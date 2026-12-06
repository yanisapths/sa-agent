-- Invite list for Google sign-in. Run in the Supabase SQL editor.
-- Emails are lowercase. Service role only: RLS is on and there are no
-- policies, so the anon key cannot read who is invited. requireAuth looks
-- the address up with the service-role key on every real JWT.
--
--   insert into public.allowed_emails (email) values ('person@example.com');
--   delete from public.allowed_emails where email = 'person@example.com';
--
-- A Google account that is not in this table still gets an auth.users row.
-- Access is denied anyway. Removing stray rows is a manual delete from
-- auth.users.

create table if not exists public.allowed_emails (
  email text primary key,
  created_at timestamptz not null default now(),
  constraint allowed_emails_lowercase check (email = lower(email))
);

alter table public.allowed_emails enable row level security;

notify pgrst, 'reload schema';

-- Rollback:
--   drop table if exists public.allowed_emails;
