# Save a Quote and the Upcoming list

Signed in, the Calculator's `Save as Quote` keeps the current calculation as a Quote with a name and an event date, and the Ledger lists Quotes under `Upcoming` (issue #17). The UI is in `src/components/SaveSheet.tsx` (shared with Jobs) and `src/components/UpcomingQuotes.tsx`. All data access goes through `src/lib/repository.ts`. `src/hooks/useQuotes.ts` returns null unless both `VITE_NEON_AUTH_URL` and `VITE_NEON_DATA_API_URL` are valid, and null hides every piece of Quote UI.

## Sub-features

- `quotes-unconfigured`: with sign-in unset, the Calculator's action bar is exactly `Copy Text`, `Save Image`, `Reset`, there is no Save sheet in the page, and the Ledger has no `Upcoming` section and keeps its "Sign-in isn't available yet" note. This is what production looks like until Yuan's setup.
- `quotes-no-data-api`: signed in but with no Data API URL, there is still no Save button.
- `quotes-signed-out`: `Save as Quote` opens a sheet that offers `Sign in with Google` and shows no error. Nothing is sent to the Data API. The Ledger shows no `Upcoming`.
- `quotes-save`: signed in, the sheet shows the Mode and expected profit; an empty name is refused; a server failure keeps the sheet open with "not saved"; a good save closes the sheet with the toast `Saved Quote: <name>`. The request carries the Neon Auth JWT, no user id, the Mode, every input including the custom rows, and the figures on screen.
- `quotes-upcoming`: the Ledger lists the Quote with name, date, Mode and predicted net profit.
- `quotes-320`: the Ledger with `Upcoming` and the open Save sheet fit 320px.

## How to get to it (user POV)

- Calculator → `Save as Quote` (above Copy Text / Save Image / Reset).
- Ledger → `Upcoming`, at the top.

## Driving it with verify.mjs

- Run `--only quotes`. It starts four dev servers: `dev-auth-unconfigured`, `dev-quotes-no-data-api`, `dev-quotes-signed-out` and `dev-quotes-signed-in`.
- The last three point the real app and the real `@neon/auth` SDK at `scripts/fake-neon.mjs`, a local stand-in for Neon Auth's `get-session` (signed in or out by path, with a `set-auth-jwt` header) and the Data API's `/quotes` (PostgREST shape). Setting `failNextPost` makes the next save fail with a 503.
- The date field takes key presses, not inserted text, so the journey types `03142027` with `Input.dispatchKeyEvent`. That order assumes Chrome's en-US date format.

## Not covered

- Real Neon: the JWT Neon Auth issues, the Data API accepting it, and RLS on Neon itself. RLS is proved against real Postgres (PGlite) in `db/quotes-rls.test.ts` and `db/anonymous-rls.test.ts` by `npm test`. The live path needs Yuan's setup: apply `db/migrations/0001_quotes.sql` and `0002_jobs.sql`, set both URLs, sign in, save a Quote, and see it under Upcoming on a second device.
- The fake server trusts any request that carries its JWT. It does not model expiry or refresh.
