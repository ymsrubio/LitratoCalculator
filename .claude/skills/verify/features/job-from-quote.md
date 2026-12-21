# Log a Job from a Quote

Signed in, each Quote in the Ledger's `Upcoming` has a `Log as Job` strip. It opens Job entry with the Quote's Mode, inputs, name and date, and the saved Job is linked to that Quote, which then leaves Upcoming and can't be changed or deleted (issue #29). The UI is the `Log as Job` button in `src/components/UpcomingQuotes.tsx`, the App's `jobSource` state, and `startJobFrom` plus the Job-entry banner and `Save Job` sheet in `Calculator.tsx`. `src/lib/job-source.ts` keeps the Quote being logged in sessionStorage so a reload keeps the link. `repository.listUpcomingQuotes()` leaves out Quotes that already have a Job.

## Sub-features

- `log-unconfigured`: with sign-in unset, no `Log as Job` and no Job entry exist.
- `log-open`: every Upcoming Quote offers `Log as Job`. Tapping it opens Job entry in the Quote's Mode with every input, custom rows included, and the banner names the Quote and its date.
- `log-save`: the sheet starts with the Quote's name and event date. Changing figures first changes the Job only: the POST to `/jobs` carries `quote_id` and the corrected figures, and the Quote in the fake's state keeps its own.
- `log-restore`: saving puts back the calculation that was on screen before, as Job entry always does.
- `log-frozen`: the logged Quote leaves Upcoming, the Job shows in the Ledger, and a PATCH of the Quote touches no rows.
- `log-reload`: after a reload in Job entry, the banner still names the Quote and the save still sends its `quote_id`.
- `log-twice`: if another phone logged the same Quote first, the save is refused (409) with "That Quote has already been logged as a Job".
- `log-signin`: signed out mid-way, Save Job offers sign-in; back from the Google round trip (issue #20's resume), the Job form reopens with the corrected figures, the Quote's name and date, and the save still sends its `quote_id`.
- `log-320`: Upcoming with the `Log as Job` strips fits 320px.

## How to get to it (user POV)

- Ledger → `Upcoming` → `Log as Job` under a Quote.

## Driving it with verify.mjs

- Run `--only job-from-quote`. It seeds two Quotes straight into `fake-neon.mjs`'s state and empties its Jobs.
- `fake-neon.mjs` mirrors migration 0003: a Job's `quote_id` must name a Quote (else 403) and may be used once (else 409), and a Quote with a Job is hidden from PATCH and DELETE.

## Not covered

- Real Neon. The link, freeze and column rules are proved against real Postgres in `db/job-from-quote-rls.test.ts`, not here.
- Deleting a Job so its Quote comes back. There is no Job delete in the app yet; the database side is in the pglite tests.
