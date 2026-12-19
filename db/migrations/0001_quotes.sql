-- Quotes: a saved prediction for one upcoming engagement (CONTEXT.md § Quote).
--
-- Requires the Neon Data API to be enabled on the branch first: that installs
-- pg_session_jwt, which provides auth.user_id() (the JWT `sub`, as text), and
-- creates the `authenticated` role every signed-in request runs as.
--
-- Isolation is enforced here and nowhere else (ADR-0001). Every policy is
-- scoped to the row's owner, and a request with no user id matches nothing,
-- because NULL = user_id is never true.

begin;

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default (auth.user_id()),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  event_date date not null,
  mode text not null check (mode in ('package', 'retail', 'percent')),
  -- The full CalculationInputs, custom rows included, so a Quote can be
  -- reopened exactly as it was priced.
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object' and inputs ->> 'mode' = mode),
  -- The figures are stored, not re-derived, so a later formula change never
  -- rewrites what was predicted.
  gross_revenue numeric not null,
  total_expenses numeric not null,
  net_profit numeric not null,
  profit_margin numeric not null,
  break_even_copies integer,
  breakdown jsonb not null check (jsonb_typeof(breakdown) = 'object'),
  created_at timestamptz not null default now()
);

create index quotes_user_event_date_idx on public.quotes (user_id, event_date desc);

alter table public.quotes enable row level security;

create policy quotes_select_own on public.quotes
  for select to authenticated
  using ((select auth.user_id()) = user_id);

create policy quotes_insert_own on public.quotes
  for insert to authenticated
  with check ((select auth.user_id()) = user_id);

create policy quotes_update_own on public.quotes
  for update to authenticated
  using ((select auth.user_id()) = user_id)
  with check ((select auth.user_id()) = user_id);

create policy quotes_delete_own on public.quotes
  for delete to authenticated
  using ((select auth.user_id()) = user_id);

revoke all on public.quotes from public;
grant select, insert, update, delete on public.quotes to authenticated;

commit;
