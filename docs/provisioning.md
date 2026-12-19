# Provisioning: Neon + Google OAuth

How to (re)run the cloud setup for this app, and where every credential in
`.env.local` comes from — for whoever has to rotate one later.

## Running it

```
./scripts/provision.sh
```

It's an interactive wizard: it opens each dashboard page in your browser,
tells you exactly what to click, and captures what you paste back into
`.env.local`. See `.env.example` for the full list of variables it produces.

**This is a human-only procedure.** It involves clicking through the Neon
and Google Cloud consoles, which cannot be scripted or delegated to an
agent — an account with billing/ownership implications is being created.

Re-running the script is safe. It reads `.env.local` first: for values tied
to a resource that would be duplicated by re-running the browser steps (the
Neon project, the Google OAuth client), it asks whether to keep what's
already there instead of walking through creation again. For every other
value, pressing Enter at a prompt keeps the current one.

## Why this shape

Background: `docs/adr/0001-neon-postgres-with-rls.md` (why Neon Postgres +
RLS) and `docs/adr/0002-neon-auth-google-only.md` (why Neon Auth, why
Google-only). This script provisions the accounts those ADRs assume exist;
the app reads only the `VITE_`-prefixed ones. `VITE_NEON_AUTH_URL` drives
Google sign-in on the Account tab (`src/lib/auth.ts`); when it is missing, the
Account screen says sign-in isn't set up and the Calculator works as before.
Saving Quotes also needs `VITE_NEON_DATA_API_URL` (`src/lib/repository.ts`); with
either value missing, no Save button or Upcoming list appears.

## Settings outside `.env.local`

- **Trusted domains.** Neon Auth refuses sign-in from any address not on
  Auth → Configuration → Domains, with `INVALID_ORIGIN`. localhost is allowed
  by default. Add `https://litrato-calculator.vercel.app` once, and each Vercel
  preview URL you want to sign in on (Neon rejects `*.vercel.app` patterns).
- **Vercel.** Vite inlines `VITE_` values at build time, so the deployed site
  only has sign-in if `VITE_NEON_AUTH_URL` is set, and Quotes only if
  `VITE_NEON_DATA_API_URL` is set too, in the Vercel project's
  environment variables (Production and Preview) before the build runs.

## Where each value comes from, for rotation

| Variable | Source | Rotate by |
|---|---|---|
| `DATABASE_URL` | Neon console → project → Connection Details | Neon console → reset password on the role, then re-run the wizard's Stage 1 (it'll offer to keep the project, just paste the new string) |
| `NEON_PROJECT_ID` | Neon console → project settings, or the console URL | Doesn't rotate — identifies the project itself |
| `VITE_NEON_DATA_API_URL` | Neon console → project → Data API settings | Stable once the project exists; re-copy if Neon ever changes the endpoint |
| `VITE_NEON_AUTH_URL` | Neon console → Settings → Better Auth → Project Info | Stable per branch; re-copy only if you move Neon Auth to another branch or project. Public by design, since it is a URL and not a key |
| `GOOGLE_OAUTH_CLIENT_ID` | Google Cloud console → APIs & Services → Credentials | Doesn't rotate on its own — create a new OAuth client to replace it |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Google Cloud console → APIs & Services → Credentials | Google Cloud console → the OAuth client → "Add secret" / reset, then update Neon Auth's Google provider config and re-run the wizard's Stage 4 |
| `GOOGLE_OAUTH_REDIRECT_URI_LOCAL` / `GOOGLE_OAUTH_REDIRECT_URI_PROD` | Derived by the wizard as `<VITE_NEON_AUTH_URL>/callback/google`; registered on the Google OAuth client. Google returns to Neon, not to the app, so both hold the same value | Changes only if `VITE_NEON_AUTH_URL` does; update the Google client to match |

If a credential in this table is compromised: rotate it at its source
(the row's "Rotate by" column), then re-run `./scripts/provision.sh` and
answer "no" (don't keep) at the relevant stage so the wizard walks you
through the replacement and writes the new value.

## Never commit `.env.local`

`.env`, `.env.local`, and `.env.*.local` are all covered by `.gitignore`.
`.env.example` lists every variable name with no real value and *is*
committed — keep it in sync whenever `scripts/provision.sh` adds or renames
a variable.

## Applying the database schema

The tables and their Row-Level Security policies are SQL files in
`db/migrations/`, applied in order by a human with `DATABASE_URL`. Nothing
applies them automatically, and no agent should run them against the real
project.

1. Turn on the Data API first (wizard Stage 2). It installs `pg_session_jwt`,
   which provides `auth.user_id()`, and creates the `authenticated` role the
   policies are written for. With Neon Auth on the same branch, the Data API
   accepts Neon Auth's JWTs.
2. Apply each file once, in order:

   ```
   psql "$DATABASE_URL" -f db/migrations/0001_quotes.sql
   ```

3. Check isolation by hand once: sign in with two Google accounts, save a
   Quote on each, and confirm each sees only its own under Ledger → Upcoming.
   `npm test` proves the same policies on a local Postgres
   (`db/quotes-rls.test.ts`), not on Neon itself.
