# The Ledger's Jobs by month

Signed in, the Ledger lists Jobs below `Upcoming`, grouped by the month of each Job's date, newest first, and each month shows `Profit ₱…`, the sum of its Jobs' net profit across Modes (issue #18). A loss row has a `--loss` left edge, a `Loss` tag and a `--loss` figure. Tapping a row opens `dialog.job-details-sheet`: the four figures, then every revenue and expense line with the inputs behind it. The UI is `src/components/LedgerJobs.tsx` and `src/components/JobDetails.tsx`; grouping, totals, breakdown lines and error words are pure functions in `src/lib/ledger.ts`. Data comes from `repository.listJobs()` and `repository.listBusinessCosts()`; with no Business Costs, a month's profit is its Jobs' total, which is what this journey checks. Business Costs and the subtracted total are the [business-costs](./business-costs.md) journey.

## Sub-features

- `ledger-unconfigured`: with sign-in unset, there is no Jobs section and the original Ledger explanation stays.
- `ledger-signed-out`: no Jobs list, and no request for Jobs.
- `ledger-empty`: no Jobs and no Business Costs shows "No Jobs or Business Costs yet" with how to log a Job and add a Business Cost, not an error.
- `ledger-months`: months are newest first, Jobs newest first within a month by their own date (Nov 30 and Dec 6 land in different months), and each month's total includes Jobs of every Mode, losses included.
- `ledger-loss`: a loss row looks different from a profit row, in words and colour.
- `ledger-breakdown`: the sheet shows the Mode, net profit, photo sales with copies × price, space rental, staff with headcount × pay, and the custom Misc Fee row, and leaves out a custom row that came to ₱0.
- `ledger-offline`: with the browser offline (CDP `Network.emulateNetworkConditions`), the Jobs section says the Ledger needs an internet connection, with no rows and no empty state; back online, `Try again` loads the Jobs.
- `ledger-320`: the list and the breakdown fit 320px.

## Driving it with verify.mjs

- Run `--only ledger`. It seeds `fake.state.jobs` directly with three Jobs (Nov 30 Percentage Cut, Dec 6 Retail Booth loss, Dec 19 Package Rental), replacing whatever earlier journeys saved.

## Not covered

- Real Neon: reading Jobs live needs Yuan's setup (both migrations applied, sign-in on). RLS for Jobs is proved on PGlite in `db/jobs-rls.test.ts`.
