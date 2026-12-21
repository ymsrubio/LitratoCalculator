# Change or delete a Job

Signed in, a Job's breakdown on the Ledger offers `Change this Job` and `Delete Job` (issue #19). Change opens the Job in the Calculator in its own Mode, with every input back, under a `Changing a Job` banner; `Save changes` corrects that Job by id, never logging a second one, and Cancel or a save puts back the calculation that was on screen. Delete asks first in plain words, and a Job from a Quote says its Quote goes back to Upcoming. The data calls are `repository.updateJob` and `repository.deleteJob`; the memory is `src/lib/job-edit.ts`.

## Sub-features

- `edit-jobs-unconfigured`: with sign-in unset, there is no way to change or delete a Job.
- `edit-jobs-open`: Change restores the Mode, every input and custom row, shows `NET PROFIT` with no break-even, and `Save changes` takes Save as Quote's place.
- `edit-jobs-save`: the sheet starts from the Job's name and date; a failed save keeps the Job open; a save PATCHes `?id=eq.<id>` with no `quote_id`, `user_id` or `id`, keeps the Quote link, and leaves the Quote untouched.
- `edit-jobs-totals`: after a save, the row, both months' profit and the Job's variance against its stored Quote follow, including a Job moved to another month.
- `edit-jobs-cancel`: Cancel puts the earlier calculation back and sends nothing.
- `edit-jobs-reload`: a reload keeps the same Job open with its changes.
- `edit-jobs-busy`: while a Job is open, changing another Job or Log a Job explains what is in the way instead of replacing it.
- `edit-jobs-delete`: Delete asks first (Keep it sends nothing, a failure deletes nothing); deleting removes the row, re-totals its month, and a Job from a Quote brings that Quote back to Upcoming as it was saved, ready to log again.
- `edit-jobs-320`: the breakdown with its buttons and the delete question fit 320px, with 44px targets.

## How to get to it (user POV)

- Ledger → `Jobs and Business Costs` → tap a Job → `Change this Job` or `Delete Job`.

## Driving it with verify.mjs

- Run `--only edit-jobs`. It seeds a Quote, a Job from it and two Jobs on their own straight into `fake-neon.mjs`'s state. The fake answers PATCH and DELETE by `id=eq.`, and `state.failNextWrite` fails the next one.

## Not covered

- Real Neon. That only the owner can change or delete a Job, that the link can't be rewritten, and that a deleted Job frees its Quote unchanged are proved in `db/job-from-quote-rls.test.ts`.
