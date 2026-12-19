# Account and Google sign-in

The Account tab offers Google sign-in through Neon Auth (`src/lib/auth.ts`, `src/hooks/useAuth.ts`). It has four states: unconfigured, checking, signed out and signed in. The Calculator never asks anyone to sign in on its own; only tapping Save as Quote, which shows only when sign-in is set up, offers it (see `quotes.md`).

## Sub-features

- `account-unconfigured`: with `VITE_NEON_AUTH_URL` unset, Account says sign-in isn't available, still explains what signing in unlocks, and offers no button. Nothing on screen mentions `VITE_` or provisioning: that's jargon for the app's end user, and `docs/provisioning.md` covers it for whoever sets the app up. The page never requests the Neon Auth SDK; the `pwa` journey checks the service worker doesn't precache it either.
- `account-calculator-free`: the Calculator view contains no sign-in prompt, and it works after a visit to Account.
- `account-signed-out`: with a configured URL, Account shows what signing in unlocks and a `Sign in with Google` button.
- `account-unreachable`: when Neon Auth can't be reached, Account says so in plain words and keeps the button.
- `account-sign-in-failed`: a sign-in that fails stays on `#/account` and shows "didn't finish" with the button to retry.
- `account-320`: the signed-out screen fits 320px.

## How to get to it (user POV)

- Tap `Account` in the bottom bar.

## Driving it with verify.mjs

The journey starts two extra dev servers. Vite gives process env priority over `.env.local`, so they ignore the real config without reading it.

- `dev-auth-unconfigured` sets `VITE_NEON_AUTH_URL=''` (and `VITE_NEON_DATA_API_URL=''`).
- `dev-auth-unreachable` points it at a closed localhost port. That makes the real SDK fail at the network, which is the production boundary. No Neon API is faked.
- Run `--only account`.

## Not covered

- The Google round trip, the signed-in view, sign-out, and the session surviving a reload all need Yuan's real Neon Auth and a Google account. Prove them by hand once `.env.local` has `VITE_NEON_AUTH_URL`: sign in, reload, check the name and email, sign out, reload.
- iOS Safari. Neon keeps the session in a cookie on its own host, a different site from the app. Safari's third-party cookie blocking may drop it on reload. Test on a real iPhone.

## Gotchas

- A configured server needs `--force`, or Vite's dep cache can serve a stale optimized SDK from another variant.
- `page.eval` of an expression that returns a DOM node fails with "Object reference chain is too long". Coerce to a boolean with `!!`.
