-- Business Costs: money spent running the photobooth business that belongs
-- to no single Job, like equipment, repairs and supplies (CONTEXT.md §
-- Business Cost), issue #30. Each counts in full in the month it was paid,
-- and the Ledger takes them away from that month's Jobs' net profit.
--
-- Same isolation rules as public.quotes and public.jobs: the owner comes from
-- the JWT, every policy is scoped to that owner, a request with no user id
-- matches nothing, and the Data API's `anonymous` role has no access at all.
--
-- Updates are granted column by column, so a signed-in request can change a
-- Business Cost's name, amount and date paid but never its id, its owner or
-- when it was created. A new content column must be added to that grant.

begin;

create table public.business_costs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default (auth.user_id()),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Pesos, to the centavo. Always more than zero: a Business Cost is money out.
  amount numeric(12, 2) not null check (amount > 0),
  -- The day it was paid; it counts in that day's month.
  paid_on date not null,
  created_at timestamptz not null default now()
);

create index business_costs_user_paid_on_idx on public.business_costs (user_id, paid_on desc);

alter table public.business_costs enable row level security;

create policy business_costs_select_own on public.business_costs
  for select to authenticated
  using ((select auth.user_id()) = user_id);

create policy business_costs_insert_own on public.business_costs
  for insert to authenticated
  with check ((select auth.user_id()) = user_id);

create policy business_costs_update_own on public.business_costs
  for update to authenticated
  using ((select auth.user_id()) = user_id)
  with check ((select auth.user_id()) = user_id);

create policy business_costs_delete_own on public.business_costs
  for delete to authenticated
  using ((select auth.user_id()) = user_id);

revoke all on public.business_costs from public;
grant select, insert, delete on public.business_costs to authenticated;
grant update (name, amount, paid_on) on public.business_costs to authenticated;

-- The Data API creates `anonymous` when it is enabled. Guarded so the
-- migration still applies on a branch where it does not exist.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anonymous') then
    revoke all on public.business_costs from anonymous;
  end if;
end
$$;

commit;
