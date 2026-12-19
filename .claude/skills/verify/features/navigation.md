# Bottom navigation

A bottom bar switches between Calculator, Ledger and Account. The Calculator stays mounted while hidden, so values typed there survive a trip to another screen. Ledger and Account are placeholder screens until sign-in ships.

## Sub-features

- `nav-tabs` makes each tab show its screen and mark itself `aria-current="page"`.
- `nav-keeps-values` keeps Calculator inputs across a trip away and back.
- `nav-history` makes browser Back follow the hash route.
- `nav-deep-link` opens the matching screen from `#/ledger` or `#/account`.
- `nav-fallback` sends an unknown hash to the Calculator.

## How to get to it (user POV)

- Tap `Calculator`, `Ledger` or `Account` in the bottom bar. Or open a shared link with a hash.

## Driving it with verify.mjs

Preconditions: shipped defaults.

- **Tabs.** Type Package Price 17000. Tap `Ledger`: the hash is `#/ledger`, the heading reads `Ledger`, and the Calculator is inside `[hidden]`. Do the same for `Account`.
- **Back.** Run `history.back()`. The hash is `#/ledger` and Ledger is current.
- **Values kept.** Tap `Calculator`. Revenue is still ₱17,000.
- **Deep link and fallback.** Load `#/account` and Account is current. Load `#/nonsense` and Calculator is current.
- Run `--only navigation`.

## Gotchas

- Navigating to the same URL with only a different hash fires no load event. The harness `goto` waits on `location.href` and `readyState`, then reloads.
