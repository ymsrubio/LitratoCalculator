# Carry the calculation through sign-in

An operator can calculate signed out, tap Save, sign in with Google and come back to the same numbers with the Save sheet open again (issue #20). The pieces: `src/lib/save-resume.ts` notes which sheet asked for sign-in, in sessionStorage. `SaveSheet.tsx` writes the numbers to the autosave before it leaves for Google and reopens once the user is back signed in. `returnUrl` in `src/lib/auth.ts` always names the screen the user was on.

## Sub-features

- `carry-unconfigured`: with sign-in unset, the Calculator has no Save button or sign-in sheet.
- `carry-round-trip`: a Retail calculation with a custom row, saved straight away (before the autosave debounce fires), comes back from Google exactly as it was: the same readouts, Mode and row. The callbackURL is `<app>/#/calculator`, even when the visit started at the bare address. Neon's `?neon_auth_session_verifier` is cleared from the address.
- `carry-save`: the sheet reopens as the signed-in save form, showing the same Mode and profit, and saving it stores a Quote with the carried inputs, custom row included. The reopen request is used once.
- `carry-sign-out`: signing out does not reload the page or touch the numbers, the custom row or the on-device draft, and a reload signed out still shows them.
- `carry-cancelled`: when the user backs out of Google, the sheet stays closed, the reopen request is forgotten, the numbers stay, and Account says the sign-in didn't finish. A later sign-in from Account returns to Account, opens no Save sheet, and leaves the draft on screen.

## How to get to it (user POV)

- Calculator, signed out → `Save as Quote` → `Sign in with Google`. Log a Job and Save changes go through the same sheet.

## Driving it with verify.mjs

- Run `--only signin-carry`. It uses the `dev-session` server, whose Auth URL is `fake-neon.mjs`'s `/session/auth`, a session that changes. `sign-in/social` sends the browser to `/session/google`, which signs in and redirects to the callbackURL the way Neon does. `state.cancelNextSignIn` makes the next visit come back with `?error=access_denied` instead. `sign-out` ends the session.

## Not covered

- A real Google redirect, on Chrome Android or anywhere else, through Yuan's Neon Auth. The stand-in follows the same steps (POST, redirect, callback with a verifier), but only a live sign-in proves Neon's side.
