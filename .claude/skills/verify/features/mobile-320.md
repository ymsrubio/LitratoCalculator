# Narrow phones

The project rules require every control to render cleanly down to 320px wide, which is the smallest phone the owner might use. Nothing may stick out sideways, and the bottom bar must stay fully on screen.

## Sub-features

- `w375` checks every Mode at 375px with no horizontal overflow.
- `w320-modes` checks every Mode at 320px with no horizontal overflow.
- `w320-nav` checks that the bottom bar fits within 320px.
- `w320-forms` checks that open add-row forms do not overflow.
- `w320-screens` checks that Ledger and Account do not overflow.

## How to get to it (user POV)

- Open the app on a small phone, such as an iPhone SE (1st gen) or a small Android.

## Driving it with verify.mjs

Preconditions: shipped defaults.

- **Sweep.** For 375 and then 320, set a mobile viewport and reload. In each Mode, check that `scrollWidth` is at most the width and that no visible button, input, row or card extends past either edge. Screenshots are `mobile-320/NN-<width>-<mode>.png`.
- **Forms.** At 320, open both add-row forms with Units × Price selected and repeat the check.
- The sweep records every offender before it fails, so one run lists all of them. Run `--only mobile-320`.

## Gotchas

- **Known failing on `main` at a12246e (real defect).** At 320px, the two-control rows (`Photo Prints`, `Staff Helpers`) put their `+` stepper at x 316 to 360. That widens the page to 365px and pushes the bottom bar's `Account` item past the right edge, in every Mode. 375px is clean. Leave this check failing until the layout is fixed.
- When the page overflows, Chrome's emulated input does not use client coordinates. At 320px it pans the visual viewport (`offsetTop` 90 was observed, and a press landed 90px lower than sent). It sometimes also reports `visualViewport.scale` 0.877, which the mapping ignores. Which state appears varies from run to run. `page.click` calibrates every tap by hovering first and checks the `pointerdown` target, so a misplaced tap fails as `click missed` instead of silently tapping something else. Each tap in this journey also asserts its effect: the form opens, Units × Price becomes active, the Ledger or Account screen shows.
