# A Job's variance from its Quote

Signed in, a Job logged from a Quote shows its variance on its Ledger row: how much better or worse its net profit was than the Quote's prediction, in words and in `--profit` or `--loss` (issue #31). Its breakdown adds `Compared with the Quote`: the predicted net profit, the real net profit, the variance, and each line that came out differently, saying whether it helped or hurt. A Job with no Quote shows none of this. The rules are `src/lib/variance.ts` (`jobVariance`, `variancesByJob`); `LedgerJobs.tsx` reads the Quotes with the Jobs (`repository.listQuotes()`), and `JobDetails.tsx` shows the comparison.

## Sub-features

- `variance-unconfigured`: with sign-in unset, no variance is shown anywhere.
- `variance-row`: a Job from a Quote says e.g. `₱1,500 worse than quoted` in `--loss`, or `₱2,250.50 better than quoted` in `--profit`, to the centavo. A Job with no Quote shows no variance, not even zero.
- `variance-breakdown`: the breakdown shows the Quote's STORED net profit (the seeded Quote's inputs would compute something else today), the Job's net profit, the variance, and only the lines that differed, each with `Quoted ₱…, really ₱…` and `· Better` or `· Worse`. A Job with no Quote has no comparison.
- `variance-follows`: when the Job's stored figures change, its variance follows after a reload; the Quote's row is unchanged, and showing variance never writes to a Quote.
- `variance-logged`: a Job just logged from a Quote through `Log as Job`, with one figure changed, shows its variance on the Ledger.
- `variance-quote-missing`: a Job naming a Quote that couldn't be read says `Quote not available` on its row and in its breakdown, with no variance, never looking like a Job with no Quote (`jobsMissingQuote`).
- `variance-320`: the breakdown with its comparison and the Ledger fit 320px.

## How to get to it (user POV)

- Ledger → `Jobs` → a Job's row, then tap it for its breakdown.

## Driving it with verify.mjs

- Run `--only variance`. It seeds Quotes and Jobs (with `quote_id`) straight into `fake-neon.mjs`'s state, then changes a Job's figures in that state to stand in for an edited Job, since the app has no Job edit yet.

## Not covered

- Real Neon. That a frozen Quote stays readable to its owner, and only to them, is proved in `db/job-from-quote-rls.test.ts` and `db/quotes-rls.test.ts`.
- Editing a Job in the app. There is no Job edit screen yet; the variance follows the Job's stored figures, which `src/lib/variance.test.ts` and step 4 of this journey prove.
