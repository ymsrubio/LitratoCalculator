# Context

The shared vocabulary for this project. This file is a glossary and nothing else —
no implementation details, no specs, no decisions. Decisions live in `docs/adr/`.

## Job

A single photobooth engagement that **actually happened** — one wedding, one
birthday, one mall booth weekend. A Job is a record, not a projection: it is
logged after the fact to capture what was really earned.

Every Job is logged under exactly one **Mode**, and regardless of Mode it always
resolves to the same four figures: gross revenue, total expenses, net profit,
and margin. This is what makes Jobs of different Modes comparable and summable
in the **Ledger**. A Job's "total expenses" are only the costs of that one
engagement; costs of running the business as a whole are **Business Costs**.

A Job is explicitly *not* a what-if. A prediction made before the event is a
**Quote**. A Job may be created from a Quote once the event has happened, but it
records what really happened, not what was predicted. A Job may also exist with
no Quote at all.

## Quote

A saved prediction for one upcoming engagement: the expected figures for an
event that has not happened yet, under one **Mode**. A Quote is how a
**Calculator** exploration is kept rather than discarded.

A Quote becomes the starting point of at most one **Job**, and once it has, it
no longer changes: it stands as the record of what was expected. A Quote that
never becomes a Job is simply a prediction that did not happen; it has no
further status.

_Avoid_: estimate, plan, booking (a Quote is not a commitment from the client).

## Business Cost

Money spent on running the photobooth business that belongs to no single
**Job** — equipment, repairs, supplies. A Business Cost counts in full in the
period it was paid.

_Avoid_: expense, overhead. "Expenses" already means a Job's own costs, and
the two must never be confused in the **Ledger**.

## Ledger

The chronological history of a user's **Jobs** and **Business Costs**, ordered
by date, with profit totalled over a period (typically a month): the sum of
the Jobs' net profit minus the sum of the Business Costs. The Ledger answers
"how is the business actually doing?", which no single calculation can.

For Jobs that began as a Quote, the Ledger also shows the **variance**: the
Job's net profit minus the Quote's predicted net profit — how far reality
landed from the prediction.

The Ledger is the reason accounts exist. A Calculator needs no login; a Ledger
is a business record that must survive a cleared cache and be readable from
more than one device.

## Account

One signed-in identity, belonging to one person, owning one photobooth business.
An Account is the boundary of visibility: every Job, Quote, and Business Cost
belongs to exactly one Account, and no Account may ever see another's.

There is deliberately no notion of staff, members, or roles. Sharing a business
means sharing the login. If teams are ever needed, the concept that would be
introduced is a Business that an Account belongs to — Jobs would hang off the
Business rather than the Account.

## Mode

One of the three business arrangements a photobooth operator works under. Each
Mode has its own revenue and expense structure, because the money genuinely
flows differently:

- **Package Rental** — the operator is hired for a fixed event fee. Revenue is
  that single agreed price.
- **Retail Booth** — the operator rents a venue space and sells prints directly
  to the public. Revenue depends on how many copies actually sell, which makes
  the **Break-Even Point** meaningful here and only here.
- **Percentage Cut** — the operator sells directly at an event but owes the
  venue or organiser a share of gross revenue as commission.

## Break-Even Point

The number of copies that must be sold before a Retail Booth Job stops losing
money. It is specific to Retail Booth, because it is the only Mode where
revenue scales with volume sold rather than being agreed in advance.

## Calculator

The no-account surface: enter numbers, see profit immediately. It is the app's
front door and must stay fully usable without signing in. Signed out, it saves
no record; signed in, an exploration may be kept as a **Quote**.

Saving no record is not the same as forgetting. Signed in or out, the Calculator
keeps the in-progress numbers on the device as a draft, so closing the tab does
not throw the work away. A draft is not a **Quote** or a **Job**: it belongs to
one browser, it does not survive a cleared cache, and no other device can see it
(ADR-0003 calls these on-device drafts). An exploration only becomes a record
when it is saved as a Quote or a Job.

## Relationships

- An **Account** owns many **Jobs**, **Quotes**, and **Business Costs**.
- A **Quote** becomes at most one **Job**; a **Job** comes from at most one **Quote**.
- The **Ledger** for a period is that period's Jobs and Business Costs.
