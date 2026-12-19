# Autosave

The Calculator remembers the active Mode, every input, and the custom rows in localStorage, so a reload or a backgrounded phone brings the owner back to their own numbers. This ships with `src/lib/persistence.ts`, from commit `d846c3e` on branch `refactor/extract-calculations`. Until that merges, the journey reports `SKIPPED` on `main`.

## Sub-features

- `save-debounced` writes key `litrato-calculator:calculator-state:v1` about 400ms after the last edit.
- `restore` brings back the Mode, inputs and rows after a reload.
- `flush-on-exit` keeps an edit made less than 400ms before leaving (pagehide or visibilitychange).
- `reset-persists` makes Reset survive a reload.
- `corrupt-degrades` makes an unreadable stored value fall back to shipped defaults with no error.

## How to get to it (user POV)

- Use the Calculator, then reload, close the tab, or switch apps.

## Driving it with verify.mjs

Preconditions: the app folder contains `src/lib/persistence.ts`.

- **Restore.** In Retail, type Space Rental Fee 4200 and add `Parking` 250. Wait for the key to contain `Parking`, then reload. Every readout and the active Mode are identical, and the `Parking` card is present.
- **Flush on exit.** Type 4300 and reload at once. The field reads 4300.
- **Reset.** Tap `Reset` and reload. Net is ₱14,900 (Retail defaults).
- **Corrupt value.** Plant `{not json` in the key before the app loads, then reload. The app renders with Package defaults, Net ₱11,500.
- On `main`, run `--only autosave`. Before the merge, check out the branch in a scratch worktree with `git worktree add --detach <dir> refactor/extract-calculations`, run `npm ci` there, then run `--only autosave --app-dir <dir>`.

## Gotchas

- Writing a corrupt value from the live page and reloading does not test anything. The app's pagehide flush overwrites it during the reload. Plant it with `Page.addScriptToEvaluateOnNewDocument` instead.
- The branch predates the navigation shell, so only `autosave` (and the Calculator journeys) apply there. `navigation` and `pwa` do not.
