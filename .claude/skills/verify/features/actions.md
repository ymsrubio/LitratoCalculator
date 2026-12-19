# Copy Text, Save Image, Reset

The action bar at the bottom of the Calculator lets the owner send the numbers to someone and start over.

## Sub-features

- `copy-text` puts an emoji-formatted report for the active Mode on the clipboard and shows the toast "Summary copied!".
- `save-image-share` builds a full-length PNG and hands it to the phone's share sheet (Web Share with files).
- `save-image-download` downloads `Litrato_Profit_Report_<mode>_<ts>.png` when the browser cannot share files.
- `reset` restores the active Mode's defaults and the default rows. Other Modes keep their own inputs.

## How to get to it (user POV)

- Tap `Copy Text`, `Save Image` or `Reset` in `.actions-bar`.

## Driving it with verify.mjs

Preconditions: shipped defaults. The harness grants clipboard permission and allows downloads into the evidence folder.

- **Copy.** Tap `Copy Text`. The clipboard starts "📸 --- LITRATO PACKAGE RENTAL REPORT ---" and contains ₱11,500. Evidence is `actions/copied-report.txt`.
- **Share path.** Tap `Save Image`. The share stub receives an `image/png` named `Litrato_Profit_Report_package_*`. Its height is more than twice the viewport, so it is the full-length card. The toast reads "Shared full report image!" and `body.is-exporting-active` is removed. Evidence is `actions/shared-report.png`.
- **Download path.** With `navigator.canShare` removed, tap `Save Image` again. A PNG lands in `actions/downloads/`, again full-length, and the toast reads "Full image saved to downloads!".
- **Reset is per-Mode.** Set Package Price to 9000, add a `Parking` row, and set Retail's Space Rental Fee to 4000. In Package, tap `Reset`. Net is ₱11,500, `Parking` is gone, and Retail's Space Rental Fee is still 4000.
- Run `--only actions`.

## Gotchas

- Headless Chrome on macOS reports that it can share files, so an unstubbed `navigator.share` hangs with no sheet to answer it. That is why the share sheet is the one stubbed boundary.
- html-to-image logs `SecurityError: Failed to read the 'cssRules'` for the cross-origin Google Fonts stylesheet. The export still succeeds, so this console noise is not a failure.
- Every toast hides on its own 2.5s timer, and a new toast does not reset the old one. A toast shown soon after another can disappear almost at once, as "Full image saved to downloads!" does after "Generating full report image...". That is a small real app quirk. The harness records every toast with a MutationObserver (`waitToast`) instead of polling for the visible one.
