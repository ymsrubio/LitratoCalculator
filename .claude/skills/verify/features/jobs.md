# Log a Job

Signed in, `Log a Job` on the Ledger opens the Calculator in Job-entry state: the same three-Mode screen and arithmetic, a `Logging a Job` banner with `Cancel`, and `Save Job` where `Save as Quote` was (issue #28). `Save Job` asks for a name and the date the Job happened, which starts at today, and saves a Job with no Quote. The state lives in `src/App.tsx`; the UI is `src/components/SaveSheet.tsx`, the banner in `src/components/Calculator.tsx` and the button in `src/components/Ledger.tsx`. Words are in `src/lib/jobs.ts`. All data access goes through `src/lib/repository.ts` (`saveJob`). Like Quotes, it shows only when `src/hooks/useQuotes.ts` returns non-null.

## Sub-features

- `jobs-unconfigured`: with sign-in unset, there is no `Log a Job`, banner or `Save Job` anywhere.
- `jobs-signed-out`: `Log a Job` opens Job entry, and `Save Job` offers `Sign in with Google` with no error. Nothing reaches the Data API.
- `jobs-entry`: the banner says `Logging a Job` and that it is not saved as a Quote; the action bar is `Save Job`, `Copy Text`, `Save Image`, `Reset`. `Cancel` brings `Save as Quote` back.
- `jobs-save`: the sheet is titled `Log this Job`, names the Mode, never says Quote, and starts the date at today. An empty name is refused; a server failure keeps the sheet open with "Job was not saved"; a good save closes it with the toast `Logged Job: <name>` and leaves Job entry. The request goes to `/jobs` with the JWT, no user id, no Quote, the Mode, every input including custom rows, and the figures on screen. No Quote is saved.
- `jobs-restore`: a Package Price typed before Job entry comes back, on screen and in autosave, after Cancel, after a reload in Job entry (which resumes Job entry) and after a saved Job, which also drops the Job's Mode and custom row. Job entry in Retail Booth shows no break-even badge.
- `jobs-320`: Job entry and the Ledger with `Log a Job` fit 320px.

## How to get to it (user POV)

- Ledger → `Log a Job` (top) → Calculator in Job entry → `Save Job`.

## Driving it with verify.mjs

- Run `--only jobs`. It uses the same dev servers and `scripts/fake-neon.mjs` as `quotes`; the fake serves `/db/rest/v1/jobs` in PostgREST shape.
- The date field takes key presses, so the journey types `12192026` with `Input.dispatchKeyEvent` (en-US order).

## Not covered

- Real Neon. RLS for Jobs is proved against real Postgres (PGlite) in `db/jobs-rls.test.ts` and `db/anonymous-rls.test.ts` by `npm test`. The live path needs Yuan's setup: apply `db/migrations/0002_jobs.sql`, sign in, log a Job, and check the row in Neon.
- Listing Jobs in the Ledger is issue #18.
