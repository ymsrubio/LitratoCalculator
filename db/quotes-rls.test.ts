/**
 * Proves the quotes table's Row-Level Security against a real Postgres
 * (issue #17, ADR-0001). The suite and the Neon stand-ins are in
 * db/rls-harness.ts, shared with every table holding user data.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, BOB, as, calculationRow, describeOwnerOnlyTable, migratedDb } from './rls-harness.ts';

describeOwnerOnlyTable({ table: 'quotes', noun: 'Quote', dateColumn: 'event_date' });

/**
 * Editing and removing a Quote (issue #27) as the repository sends them:
 * PostgREST turns `PATCH /quotes?id=eq.<id>` into an update of every
 * calculation column by id, and `DELETE /quotes?id=eq.<id>&select=id` into a
 * removal by id, both with `RETURNING`. An empty result is what the app reads
 * as `not-found`.
 */
describe('editing and removing a Quote by id', () => {
  let db: PGlite;
  let alices: string;

  const edit = (tx: Transaction, id: string) =>
    tx.query<{ id: string; user_id: string; name: string }>(
      `update public.quotes set name = $2, event_date = $3, mode = $4, inputs = $5, gross_revenue = $6,
         total_expenses = $7, net_profit = $8, profit_margin = $9, break_even_copies = $10, breakdown = $11
       where id = $1 returning *`,
      [id, 'Repriced', '2027-04-01', 'retail', JSON.stringify({ mode: 'retail' }), 22500, 7600, 14900, 66.2, 43, '{}'],
    );

  const remove = (tx: Transaction, id: string) =>
    tx.query<{ id: string }>('delete from public.quotes where id = $1 returning id', [id]);

  beforeAll(async () => {
    db = await migratedDb();
  });

  beforeEach(async () => {
    await db.exec('truncate public.quotes cascade');
    const row = { name: 'Cruz wedding', ...calculationRow('event_date') };
    const cols = Object.keys(row);
    alices = await as(db, ALICE, async (tx) =>
      (await tx.query<{ id: string }>(
        `insert into public.quotes (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        Object.values(row),
      )).rows[0].id,
    );
  });

  it("returns no row, and changes nothing, when another Account edits someone's Quote", async () => {
    expect((await as(db, BOB, (tx) => edit(tx, alices))).rows).toEqual([]);
    const { rows } = await db.query<{ name: string; mode: string }>('select name, mode from public.quotes where id = $1', [alices]);
    expect(rows[0]).toEqual({ name: 'Cruz wedding', mode: 'package' });
  });

  it("returns no row, and removes nothing, when another Account removes someone's Quote", async () => {
    expect((await as(db, BOB, (tx) => remove(tx, alices))).rows).toEqual([]);
    expect((await db.query('select 1 from public.quotes where id = $1', [alices])).rows).toHaveLength(1);
  });

  it('lets the owner edit every column of their Quote, keeping it theirs and keeping its id', async () => {
    const { rows } = await as(db, ALICE, (tx) => edit(tx, alices));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: alices, user_id: ALICE, name: 'Repriced' });
    expect((await db.query('select 1 from public.quotes')).rows).toHaveLength(1);
  });

  it('lets the owner remove their Quote, and a second removal finds nothing', async () => {
    expect((await as(db, ALICE, (tx) => remove(tx, alices))).rows).toEqual([{ id: alices }]);
    expect((await as(db, ALICE, (tx) => remove(tx, alices))).rows).toEqual([]);
  });
});
