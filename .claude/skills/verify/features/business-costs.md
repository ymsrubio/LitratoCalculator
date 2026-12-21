# Business Costs

Signed in, the Ledger's `Jobs and Business Costs` section has `Add a Business Cost`. A Business Cost has a name, one amount and the date paid, with no Mode and no rows (CONTEXT.md § Business Cost, issue #30). It is listed with the Jobs by date, looks unlike a Job, and comes off its month's profit. Tapping one opens it to change or delete. The UI is `src/components/BusinessCostSheet.tsx`, the cost rows, the month split and the delete question in `src/components/LedgerJobs.tsx`, and the words in `src/lib/business-costs.ts`. Month totals are `groupLedgerByMonth` in `src/lib/ledger.ts`.

## Sub-features

- `costs-unconfigured`: with sign-in unset, there is no way to add a Business Cost and none is listed.
- `costs-signed-out`: signed out, there is no Business Costs section, and nothing is asked of the Data API.
- `costs-add`: the sheet asks for a name, an amount in pesos and the date paid. An amount of 0 is refused before anything is sent. A server failure keeps the sheet open with "not saved". A good save POSTs `{ name, amount, paid_on }` with the JWT and no user id, and the Ledger says `Added Business Cost: <name>`.
- `costs-month`: a month's `Profit` is its Jobs' net profit minus its Business Costs, and a line under it shows `Jobs ₱… − Business Costs ₱…`. Entries are listed together, newest first. A Business Cost row has a receipt icon, a dashed edge on the page tint, the words `Business Cost` and its amount as money out (`−₱…`). It is never counted as a `.ledger-job`.
- `costs-loss`: a month with only a Business Cost appears, with a loss.
- `costs-edit`: the sheet starts from the saved name, amount and date. `Save changes` PATCHes that row by id, creates nothing, and the total follows.
- `costs-delete`: `Delete` asks "Delete this Business Cost?" by name and says it can't be undone. `Keep it` sends nothing. Confirming sends one DELETE, and the row and its now-empty month go.
- `costs-words`: no Business Cost text says "expense" or "overhead".
- `costs-320`: the sheet and the Ledger fit 320px.

## How to get to it (user POV)

- Ledger → `Jobs and Business Costs` → `Add a Business Cost`, or tap a Business Cost row.

## Driving it with verify.mjs

- Run `--only business-costs`. It seeds Jobs straight into `fake-neon.mjs`'s state and empties `business_costs`. It uses `failNextPost` for the server failure.
- `fake-neon.mjs` serves `/db/rest/v1/business_costs` like the other tables, ordered by `paid_on`. The fake is shared by every journey in a run, so a journey that needs an empty Ledger empties both `jobs` and `business_costs`.

## Not covered

- Real Neon. Isolation, the column update grants and the amount check are proved against real Postgres in `db/business-costs-rls.test.ts` and `db/anonymous-rls.test.ts`, not here.
- Offline. The Ledger's offline message covers both lists and is driven by the `ledger` journey.
