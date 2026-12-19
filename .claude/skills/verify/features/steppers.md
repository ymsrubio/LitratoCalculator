# Steppers and inputs

Every factor can be nudged with `-` and `+` steppers or typed directly. The readouts update on each tap or keystroke.

## Sub-features

- `big-steppers` are the full-width steppers: `+ 1k` and `- 1k` for Package Price, `+ 500` for Space Rental Fee, `+ 5%` for Organizer Cut.
- `mini-steppers` are the round `-` and `+` in two-control rows: Photo Prints Volume and Cost per Print, Staff Helpers Headcount and Pay per Helper, Photo Sales, Production & Staff.
- `typed-inputs` are typed values in `.factor-input` and `.dual-input`.
- `shared-values` covers how print cost, staff and travel carry across Modes.

## How to get to it (user POV)

- On the Calculator, tap a stepper or tap a number and type over it.

## Driving it with verify.mjs

Preconditions: shipped defaults, Package Rental active.

- **Big stepper.** Tap `+ 1k`. Net Profit becomes ₱12,500.
- **Typed price.** Type `20000` into Package Price. Revenue is ₱20,000 and Net is ₱16,500.
- **Mini steppers and typed travel.** Tap Photo Prints Volume `+` (100 to 120), Staff Helpers Headcount `+` (2 to 3), and type `1500` in Gas & Travel. Expenses are ₱4,740, Net ₱15,260, Margin 76%.
- **Minus.** Tap Cost per Print `-` (12 to 11). Expenses are ₱4,620.
- **Shared values.** Switch to Percentage Cut and tap `+ 5%`. Expenses are ₱10,575: a 25% cut of ₱22,500, plus prints at ₱11, 3 staff, ₱1,500 travel, and ₱300 misc.
- Run `--only steppers`. Proof is `steppers/*.png` and `report.json`.

## Gotchas

- An input shows empty, not `0`, when its value is zero (`value === 0 ? ''`). Read readouts, not input text, for zero cases.
- Minus steppers floor at 0.
