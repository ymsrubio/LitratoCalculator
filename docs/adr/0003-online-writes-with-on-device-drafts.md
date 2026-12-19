---
status: accepted
---

# Online writes with on-device drafts; offline-first deferred

Saving a Job, Quote, or Business Cost writes straight to Neon, as ADR-0001
describes. The phone keeps only two things of its own: the form being filled in,
as a draft, and any saves made with no signal, which upload automatically once
the phone is back online. Reading the Ledger needs a connection. The Calculator
is unaffected and keeps working offline as it does today.

## Considered options

**Full offline-first** was the original plan: a complete local database on the
phone (IndexedDB via Dexie), an outbox of changes synced to Neon, IDs minted on
the device, last-write-wins on `updated_at`, soft deletes, and one local
database per Account with a warning before signing out with unsynced data. It
was rejected for now because it keeps two copies of every record, and keeping
them in agreement is where offline-first bugs live: lost edits under
last-write-wins, data discarded at sign-out, and every schema change migrated
twice. In a money record those bugs surface as missing or duplicated Jobs.

What it would have bought is small for our users. A Job is logged after the
event, and the operator usually has mobile data. The draft and pending-upload
list already guarantee that nothing typed is lost; the only remaining gap is
reading past records with no signal.

## Consequences

The phone stores small, short-lived data only, so browser storage of the kind
the Calculator's autosave already uses is enough, and no local database or sync
engine is introduced. With a draft protecting any half-filled form, the
installed app can keep updating silently instead of prompting the user.

If reading the Ledger offline becomes a real need, full offline-first should be
proposed as a new ADR superseding this one, not added piecemeal.
