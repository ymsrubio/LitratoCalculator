-- Jobs: a record of an engagement that actually happened (CONTEXT.md § Job),
-- issue #28. Same shape and rules as public.quotes in 0001_quotes.sql: the
-- owner comes from the JWT, every policy is scoped to that owner, and a
-- request with no user id matches nothing.
--
-- A Job logged on its own has no Quote. The link from a Job to the Quote it
-- came from, with its one-to-one and freeze rules, is issue #29's migration.
--
-- Also closes both tables to the Data API's `anonymous` role explicitly, so
-- no default privilege Neon grants that role can ever open them. The policies
-- are `to authenticated` only, so RLS would already return nothing; the
-- revoke makes an anonymous read or write fail outright instead.

begin;

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default (auth.user_id()),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- The day the Job happened.
  job_date date not null,
  mode text not null check (mode in ('package', 'retail', 'percent')),
  -- The full CalculationInputs, custom rows included, as actually happened.
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object' and inputs ->> 'mode' = mode),
  -- Stored, not re-derived, so a later formula change never rewrites history.
  gross_revenue numeric not null,
  total_expenses numeric not null,
  net_profit numeric not null,
  profit_margin numeric not null,
  break_even_copies integer,
  breakdown jsonb not null check (jsonb_typeof(breakdown) = 'object'),
  created_at timestamptz not null default now()
);

create index jobs_user_job_date_idx on public.jobs (user_id, job_date desc);

alter table public.jobs enable row level security;

create policy jobs_select_own on public.jobs
  for select to authenticated
  using ((select auth.user_id()) = user_id);

create policy jobs_insert_own on public.jobs
  for insert to authenticated
  with check ((select auth.user_id()) = user_id);

create policy jobs_update_own on public.jobs
  for update to authenticated
  using ((select auth.user_id()) = user_id)
  with check ((select auth.user_id()) = user_id);

create policy jobs_delete_own on public.jobs
  for delete to authenticated
  using ((select auth.user_id()) = user_id);

revoke all on public.jobs from public;
grant select, insert, update, delete on public.jobs to authenticated;

-- The Data API creates `anonymous` when it is enabled. Guarded so the
-- migration still applies on a branch where it does not exist.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anonymous') then
    revoke all on public.quotes, public.jobs from anonymous;
  end if;
end
$$;

commit;
