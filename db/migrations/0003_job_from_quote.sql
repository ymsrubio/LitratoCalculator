-- Logging a Job from a Quote (CONTEXT.md § Quote, issue #29).
--
-- A Job may name the Quote it came from. The rules, all enforced here rather
-- than in the app (ADR-0001):
--   * A Quote becomes at most one Job: quote_id is unique.
--   * A Job may only name one of its own Account's Quotes. The foreign key
--     alone would accept another Account's Quote id, because foreign key
--     checks ignore RLS, so a restrictive policy checks the owner too.
--   * Once a Quote has a Job it is frozen: restrictive policies hide it from
--     UPDATE and DELETE, so a change or delete touches no rows. The foreign
--     key's ON DELETE RESTRICT is a second guard for any path that skips RLS.
--     Deleting the Job (issue #19) frees the Quote again.
--   * The link never changes once made, and no one may rewrite a row's id,
--     owner or creation time: signed-in requests may update only the content
--     columns of either table (review of PR #45 found the owner could change
--     quotes.id through the Data API).

begin;

alter table public.jobs
  add column quote_id uuid unique
    references public.quotes (id) on update restrict on delete restrict;

-- The link must name the signed-in Account's own Quote. Restrictive, so it
-- narrows the owner-only policies of 0002 instead of widening them.
create policy jobs_quote_is_own_insert on public.jobs
  as restrictive for insert to authenticated
  with check (
    quote_id is null
    or exists (
      select 1 from public.quotes q
      where q.id = quote_id and q.user_id = (select auth.user_id())
    )
  );

create policy jobs_quote_is_own_update on public.jobs
  as restrictive for update to authenticated
  using (true)
  with check (
    quote_id is null
    or exists (
      select 1 from public.quotes q
      where q.id = quote_id and q.user_id = (select auth.user_id())
    )
  );

-- A Quote that has become a Job no longer changes.
create policy quotes_not_logged_update on public.quotes
  as restrictive for update to authenticated
  using (not exists (select 1 from public.jobs j where j.quote_id = quotes.id));

create policy quotes_not_logged_delete on public.quotes
  as restrictive for delete to authenticated
  using (not exists (select 1 from public.jobs j where j.quote_id = quotes.id));

-- Updates may touch content only: never id, user_id, created_at or the link.
revoke update on public.quotes, public.jobs from authenticated;

grant update (
  name, event_date, mode, inputs,
  gross_revenue, total_expenses, net_profit, profit_margin, break_even_copies, breakdown
) on public.quotes to authenticated;

grant update (
  name, job_date, mode, inputs,
  gross_revenue, total_expenses, net_profit, profit_margin, break_even_copies, breakdown
) on public.jobs to authenticated;

commit;
