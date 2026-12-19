# Calculator Modes

The Calculator has three Modes for three kinds of job. Switching Mode swaps the input rows and recomputes Net Profit, Revenue, Total Expenses and Margin straight away.

## Sub-features

- `mode-package` shows Package Rental revenue and costs, with no Break-Even tag.
- `mode-retail` shows Retail Booth figures with a Break-Even tag in copies.
- `mode-percent` shows Percentage Cut figures, including the organizer's cut.

## How to get to it (user POV)

- Open the app. The Calculator is the front door, and Package Rental is active.
- Tap a Mode tab: `Package Rental`, `Retail Booth` or `Percentage Cut`.

## Driving it with verify.mjs

Preconditions: shipped defaults (see the README table).

- **Each Mode.** Run `node .claude/skills/verify/scripts/verify.mjs --only modes`. For each tab, `.tab-btn.active` carries the tab's name. The readouts match the README table, and `.breakeven-tag` reads `43 copies sold` in Retail only.
- **Proof.** `modes/0N-mode-<mode>.png` for each Mode, and the claims in `report.json`.

## Gotchas

- The Break-Even text is "🎯 Break-even: 43 copies sold". A naive number parse picks up the hyphen and reads -43. Parse the number before `copies`.
- Shared inputs (print cost, staff, travel, Misc Fee rows) carry across Modes. Only Mode-specific inputs differ, so a change in one Mode can move the readouts of another.
