# Reopen, change and delete a Quote

Signed in, tapping a Quote in the Ledger's `Upcoming` opens it in the Calculator to change it, and its bin deletes it after asking (issue #27). The UI is `src/components/UpcomingQuotes.tsx` (rows, bin, delete question), `src/components/ConfirmSheet.tsx`, the Quote-edit banner and `Save changes` sheet in `Calculator.tsx`, and the App's `quoteEdit` state. `src/lib/quote-edit.ts` keeps the numbers that were on screen before the Quote opened, in sessionStorage.

## Sub-features

- `edit-unconfigured`: with sign-in unset, nothing can be opened, changed or deleted, because no Upcoming list or editing banner exists.
- `edit-open`: tapping a Quote opens it in its Mode with every input, custom rows included, and a banner names it. `Save changes` takes the place of `Save as Quote`.
- `edit-save`: the sheet starts with the Quote's name and date. A server failure keeps the sheet open with "not saved". A good save shows `Updated Quote: <name>`, sends `PATCH /quotes?id=eq.<id>` with the JWT and no user id or id in the body, and creates no Quote.
- `edit-restore`: saving, or Cancel, puts back the calculation that was on screen before the Quote opened, on screen and in autosave. Cancel saves nothing.
- `edit-reload`: after a reload while editing, the same Quote is still being changed, and Cancel still restores the earlier calculation.
- `edit-busy`: while a Quote is open, tapping another Quote or `Log a Job` shows "Finish what's in the Calculator first" instead of replacing it. Job entry blocks opening a Quote the same way.
- `delete`: the bin asks "Delete this Quote?" by name and says it can't be undone. `Keep it` sends nothing. A failure says "not deleted" and keeps the Quote. A good delete removes the row at once and the Ledger confirms it.
- `edit-320`: rows, 44px bins and the delete question fit 320px.

## How to get to it (user POV)

- Ledger → `Upcoming` → tap a Quote, or tap its bin.

## Driving it with verify.mjs

- Run `--only edit-quotes`. It seeds two Quotes straight into `fake-neon.mjs`'s state, replacing whatever earlier journeys saved. It also uses `failNextWrite`, which makes the next PATCH or DELETE fail with a 503.
- `fake-neon.mjs` answers PATCH and DELETE filtered by `id=eq.<id>` with the rows they touched, and with none for an unknown id, which is how RLS makes another Account's Quote look.

## Not covered

- Real Neon. That the Data API runs these updates and deletes under RLS is proved against real Postgres in `db/quotes-rls.test.ts` (the shared harness plus "editing and removing a Quote by id"), not here.
- A Quote that has become a Job can't be changed. That rule belongs to #29, which converts Quotes into Jobs.
