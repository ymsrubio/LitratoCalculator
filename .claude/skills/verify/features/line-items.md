# Misc Fee and Revenue rows

The user can add their own Misc Fee rows (expenses, in every Mode) and Revenue rows (add-on products, in Retail and Percentage Cut). Each row is a flat amount or units × price, and each can be deleted.

## Sub-features

- `misc-add-flat` adds a flat Misc Fee row, which raises Total Expenses.
- `misc-add-unit` adds a units × price Misc Fee row.
- `misc-delete` deletes a custom or a default row (Food / Crew Meals). The amount comes off and a toast says "Removed: <name>".
- `misc-badge` checks the Misc Fees `Total:` badge, which sums all rows.
- `revenue-add` adds units × price and flat Revenue rows, which raise Revenue but not Expenses.
- `revenue-stepper` checks the inline unit stepper on the default Magnet Add-ons row.
- `break-even` checks that Revenue rows lower Break-Even: ceil(max(0, overhead − add-on revenue) / (price − print cost)).

## How to get to it (user POV)

- Scroll to `5. Misc Fees` and tap `Add Misc Fee Item`.
- In Retail Booth or Percentage Cut, tap `Add Product / Revenue Item` under `2. Add-on Products`.

## Driving it with verify.mjs

Preconditions: shipped defaults.

- **Flat fee.** Add `Parking`, Flat Amount 250. Expenses are ₱3,750 and the toast reads "Added misc fee: Parking".
- **Unit fee.** Add `Props`, 3 × 100. Expenses are ₱4,050 and the Misc badge reads ₱850.
- **Delete.** Delete `Parking`, then `Food / Crew Meals`. Both cards are gone and Expenses are back to ₱3,500.
- **Revenue row.** In Retail, add `Keychain`, 4 × 75. Revenue rises by 300, Expenses do not change, and Break-Even is 40.
- **Inline stepper and flat revenue.** Magnet Add-ons `+` adds ₱50. `Sponsorship`, Flat Revenue 500, adds ₱500. Deleting `Keychain` removes ₱300.
- Run `--only line-items`.

## Gotchas

- The Revenue form's flat toggle reads `Flat Revenue`, not `Flat Amount`, and it defaults to units. The Misc form defaults to flat.
- Misc Fee rows are shared across all three Modes.
