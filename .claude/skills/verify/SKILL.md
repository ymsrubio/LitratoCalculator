---
name: verify
description: Prove a LitratoCalculator change works in the running app, not just in tests. Drives the real Vite app in headless Chrome the way the studio owner uses it (Modes, steppers, Misc Fee and Revenue rows, Net Profit / Total Expenses / Break-Even readouts, Copy Text, Save Image, Reset, autosave, bottom navigation, the Account screen and Google sign-in states, PWA install and offline, 320px phones) and drives scripts/provision.sh in tmux. Use after any UI, calculation, routing, PWA, or provisioning change, or when asked to run, screenshot, or click through the app.
---

# Verify LitratoCalculator

LitratoCalculator is a static React + Vite single-page app with no backend of its own. The user is the studio owner on a phone. The harness is `scripts/verify.mjs`. It starts its own Vite server on a free port and its own headless Chrome with a throwaway profile. It then runs one journey per feature in `features/`, clicking with real mouse events and typing real keyboard text. It needs no npm packages beyond the app's own: CDP goes over Node's built-in WebSocket.

Read `features/README.md` before driving. Each feature file there is the recipe and the expected end state.

## Launch

From the repo root, with dependencies installed (`npm ci`):

```bash
node .claude/skills/verify/scripts/verify.mjs
```

That runs every journey. To run some of them:

```bash
node .claude/skills/verify/scripts/verify.mjs --only modes,line-items
```

Journey ids: `modes`, `steppers`, `line-items`, `actions`, `navigation`, `account`, `autosave`, `pwa`, `mobile-320`, `quotes`, `jobs`, `edit-quotes`, `signin-carry`, `ledger`, `job-from-quote`, `business-costs`, `variance`, `edit-jobs`, `provisioning`.

The flags are as follows.

- `--app-dir <dir>` drives another checkout, such as a branch in a scratch worktree. Evidence still goes to this repo.
- `--url <url>` drives an already running dev server instead of starting one. Run `doctor.sh <url>` first and drive it only if this session started it.
- `--headed` shows the Chrome window.
- `--keep-servers` leaves the Vite servers running after the run. Kill them yourself by process group.
- `--out <dir>` sets the evidence directory.

Readiness means usable, not just served. The runner waits until the server returns the HTML with `<div id="root">`. Each journey then waits until `.profit-main-value` and `.actions-bar` are visible. The `pwa` journey runs `npm run build` and drives `vite preview`, because the service worker is not registered under `vite dev`.

Exit code `0` means every selected journey passed or was skipped with a reason. Exit code `1` means at least one failed.

## Doctor

Run this first, and whenever something looks off:

```bash
.claude/skills/verify/scripts/doctor.sh [app-url]
```

It is read-only. It checks Node (which needs built-in `WebSocket`, so Node 22 or later), Chrome (`CHROME_PATH` overrides the macOS default), tmux, and `node_modules`. It reports whether `src/lib/persistence.ts` exists, which decides if `autosave` runs, and lists leftover verify Chrome processes. Given a URL, it checks that the URL serves this app and names the process and folder that own the port.

## Drive

Every journey lives in `scripts/verify.mjs` under `JOURNEYS`. Use the same vocabulary when adding steps. All of these come from `src/components/*.tsx`.

- **Mode tabs.** `.tab-btn` with the text `Package Rental`, `Retail Booth` or `Percentage Cut`. The active one has `.active`.
- **Readouts.** `.profit-main-value` is Net Profit. `.subbar-item` with the label `REVENUE`, `EXPENSES` or `MARGIN` holds the other figures. `.breakeven-tag` shows only in Retail and reads "N copies sold".
- **Factor rows.** `row(title)` finds a `.factor-row` or `.factor-row-dual` by its title, such as `Package Price`, `Gas & Travel`, `Space Rental Fee` or `Organizer Cut`. `dual(rowTitle, label)` finds one half of a two-control row, such as `dual('Photo Prints', 'Volume')` or `dual('Staff Helpers', 'Headcount')`. Steppers are `.stepper-minus` and `.stepper-plus` inside it. The big steppers are `.stepper-btn` with the text `+ 1k`, `- 1k`, `+ 500` or `+ 5%`.
- **Line items.** The `.add-misc-trigger-btn` text is `Add Misc Fee Item` or `Add Product / Revenue Item`. The form is `.add-misc-form-box`, and its type toggles are `.type-btn` with the text `Flat Amount`, `Flat Revenue` or `Units × Price`. Save is `.form-btn-save`. A row is `.custom-misc-card` found by `.custom-misc-name`, and delete is `.trash-btn`. `addRow()` drives the whole form.
- **Actions.** `.action-btn` with the text `Copy Text`, `Save Image` or `Reset`. Feedback is `.toast-msg.show`.
- **Navigation.** `nav.bottom-nav .bottom-nav-item` with the text `Calculator`, `Ledger` or `Account`. The active one has `aria-current="page"`. Routes are hashes: `#/calculator`, `#/ledger`, `#/account`.

`page.click(expr)` scrolls the element into view instantly. It refuses the click if another element covers the point. It then hovers to calibrate where Chrome's input events land, presses there, and fails with `click missed` unless a `pointerdown` reached the target. `page.fill(expr, value)` clicks, selects, and types. Use these instead of `element.click()` or setting `.value`, so a step proves what a finger would do.

## Evidence

Each run writes to `.claude/verify-runs/<timestamp>/`, which git ignores. Inside it are the following.

- `report.json` holds every claim with its observed value, the journey status, the git HEAD and the app folder.
- `<journey>/NN-*.png` are screenshots taken after each meaningful action. On failure the last one is `NN-failure.png`.
- `<journey>/console.log` is the page console, including exceptions.
- `actions/copied-report.txt` is the text read back from the clipboard. `actions/shared-report.png` is the file handed to the share sheet, and `actions/downloads/*.png` is the downloaded image.
- `provisioning/` holds `results.txt`, `transcript.txt` (the tmux pane), `opened-urls.txt`, and the env file it wrote with values redacted.
- `server-dev.log` and `server-preview.log` hold Vite's output.

The proof standards are these.

- Drive the user path. Never call React setters, never write inputs with JavaScript, and never seed localStorage except in the corrupt-storage step that exists to test it.
- Check the action and the resulting state. Every assertion prints its observed value, so a pass carries its own evidence.
- Check side effects next to the screen: clipboard contents, the PNG's bytes and height, localStorage after a reload, and the provisioning env file.
- Stub only at real production boundaries. The OS share sheet (`navigator.share`) is stubbed to capture the file the app hands over. The provisioning wizard's `open` command is shimmed, and its `ENV_FILE` points into the evidence folder. The `account` journey points `VITE_NEON_AUTH_URL` at a closed port so the real SDK fails at the network. The `quotes`, `jobs`, `edit-quotes`, `signin-carry`, `ledger`, `job-from-quote`, `business-costs`, `variance` and `edit-jobs` journeys run the real app and SDK against `scripts/fake-neon.mjs`, a local stand-in for Neon Auth and the Data API, because a live sign-in needs Yuan's Neon project; RLS is proved against real Postgres by `npm test` instead. Nothing else is stubbed.
- When a journey fails on a real app defect, leave it failing and report it. Never weaken an assertion to get a pass.

## Cleanup

The runner tears down what it started, even on failure. That is its Chrome (by pid, with the temp profile deleted), its Vite process groups (`kill -<pgid>`), and its tmux session. With `--keep-servers`, the pgids are printed as `server ready at ... (pgid N)`. Stop them with `kill -TERM -N`. Never `pkill vite` or `pkill Chrome`: other sessions and the user's own browser run them too.

Evidence is never deleted by cleanup. Delete old `.claude/verify-runs/*` folders by hand when they are no longer needed.

## Isolation

Two runs can share a machine. Each gets a free port, its own Chrome profile, its own tmux session name, and its own evidence folder. Every journey except `pwa` runs in a separate incognito-like browser context, so localStorage and the service worker never leak between journeys. `pwa` uses the profile's default context, because Chrome reports `in-incognito` as an installability error otherwise.

## Helpers

- `scripts/verify.mjs` is the journey runner described above.
- `scripts/cdp.mjs` is the minimal CDP client: `launchChrome`, `openPage`, and `Page` with `goto`, `reload`, `click`, `fill`, `eval`, `waitUntil`, `screenshot` and `viewport`.
- `scripts/provision-drive.sh <app-dir> <evidence-dir>` drives `scripts/provision.sh` twice in tmux, a fresh run and then a re-run. It writes PASS and FAIL lines to `results.txt`. The `provisioning` journey calls it.
- `scripts/doctor.sh [url]` is the read-only readiness check.

## Limits

- This harness cannot test a real install prompt, a real home-screen launch, or iOS Safari. `pwa` checks what Chrome itself reports: the manifest, `Page.getInstallabilityErrors`, the service worker taking control, and an offline reload.
- The phone share sheet is stubbed. The harness proves the app produces and hands over a full-length PNG, not what the OS does with it.
- `provisioning` proves the wizard's flow, its env-file writes, hidden secret input, and that a re-run is idempotent. The Neon and Google console steps are human-only by design (`docs/provisioning.md`) and are not exercised.
- `account` proves the unconfigured, signed-out, unreachable and failed-sign-in states. The real Google round trip and the signed-in view need Yuan's Neon Auth and a Google account, so they are proved by hand (`features/account.md`). The Neon Data API is wired in for Quotes: `quotes` proves the app's side against `fake-neon.mjs` (`features/quotes.md`).
