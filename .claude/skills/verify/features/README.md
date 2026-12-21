# LitratoCalculator verification map

This map is the maintained record of how to verify what the studio owner can do in LitratoCalculator. Read this index, then use the matching feature file as the recipe. Each file has a journey of the same name in `../scripts/verify.mjs`.

## Baseline preconditions

- Install dependencies with `npm ci` in the app folder.
- `../scripts/doctor.sh` reports `ok` on every line.
- The runner starts its own Vite server and Chrome. Never drive a server this session did not start.
- Every journey starts from the shipped defaults in a fresh browser context.

The shipped defaults below are the baseline every journey asserts against. They come from the formulas in the project's AGENTS.md section 3.

| Mode | Revenue | Total Expenses | Net Profit | Break-Even |
| --- | --- | --- | --- | --- |
| Package Rental | ₱15,000 | ₱3,500 | ₱11,500 | none shown |
| Retail Booth | ₱22,500 | ₱7,600 | ₱14,900 | 43 copies |
| Percentage Cut | ₱22,500 | ₱8,600 | ₱13,900 | none shown |

## Driving conventions

- Click and type through `page.click` and `page.fill`, which use real mouse and keyboard input. Never set React state or input values from script.
- Find elements by their visible text and stable class names. Never use coordinates or DOM order.
- Assert numbers by reading the readouts, and print the observed value with every claim.

## Proof and skip reporting

- A journey passes only when every claim holds. A journey that cannot run, such as `autosave` without `src/lib/persistence.ts`, reports `SKIPPED` with the reason. Never report a skipped journey as verified.
- A failure on a real app defect stays failing. Write the defect into that feature's `Gotchas` and report it.

## Features

- [Calculator Modes](./modes.md) covers the three Modes and their default readouts.
- [Steppers and inputs](./steppers.md) covers every kind of stepper and typed input, and how values are shared between Modes.
- [Misc Fee and Revenue rows](./line-items.md) covers adding, editing and deleting rows, plus Break-Even.
- [Copy Text, Save Image, Reset](./actions.md) covers the action bar.
- [Autosave](./autosave.md) covers surviving a reload. It ships with branch `refactor/extract-calculations`.
- [Bottom navigation](./navigation.md) covers the Calculator, Ledger and Account destinations.
- [Account and Google sign-in](./account.md) covers the Account screen's unconfigured, signed-out and failed-sign-in states.
- [Save a Quote and the Upcoming list](./quotes.md) covers Save as Quote signed in and signed out, the Upcoming list, and that none of it shows while sign-in is unset.
- [Reopen, change and delete a Quote](./edit-quotes.md) covers opening a Quote from Upcoming, saving changes over it, Cancel and reload keeping the earlier calculation, and deleting after a question.
- [Carry the calculation through sign-in](./signin-carry.md) covers Save → sign in → back to the same numbers with the sheet open, sign-out keeping them, and a cancelled sign-in.
- [Log a Job](./jobs.md) covers Log a Job on the Ledger, the Calculator's Job-entry state, Save Job signed in and signed out, and that none of it shows while sign-in is unset.
- [Log a Job from a Quote](./job-from-quote.md) covers Log as Job on an Upcoming Quote, the prefilled Job entry, the link and freeze, a reload, a Quote logged twice, and that none of it shows while sign-in is unset.
- [The Ledger's Jobs by month](./ledger.md) covers the Jobs list, monthly profit, a loss row, a Job's breakdown, the empty state, offline, and that none of it shows while sign-in is unset.
- [A Job's variance from its Quote](./variance.md) covers the variance on a Job's Ledger row and in its breakdown, the lines that differed, a Job with no Quote showing none, and that it uses the Quote's stored figures.
- [Business Costs](./business-costs.md) covers adding, changing and deleting a Business Cost on the Ledger, its row next to the Jobs, a month's profit after Business Costs, a month with only Business Costs, and that none of it shows while sign-in is unset.
- [Change or delete a Job](./edit-jobs.md) covers opening a Job from its breakdown in its own Mode, saving over it, months re-totalling, Cancel and reload, deleting with a question first, and a deleted Job's Quote returning to Upcoming.
- [Install and offline](./pwa.md) covers the PWA manifest, the service worker, and an offline reload.
- [Narrow phones](./mobile-320.md) covers layout at 375px and 320px wide.
- [Provisioning wizard](./provisioning.md) covers `scripts/provision.sh` in a terminal.
