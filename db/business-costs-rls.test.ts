/**
 * Proves the business_costs table's rules against a real Postgres (issue #30,
 * ADR-0001): one Account can never read, insert as, update or delete another
 * Account's Business Costs (the shared suite in db/rls-harness.ts), a
 * signed-in request can change only a Business Cost's name, amount and date
 * paid, and the amount is always money out, to the centavo.
 */
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, as, describeOwnerOnlyTable, migratedDb } from './rls-harness.ts';

const ROW = { amount: 2500, paid_on: '2027-03-14' };

describeOwnerOnlyTable({ table: 'business_costs', noun: 'Business Cost', dateColumn: 'paid_on', row: ROW });

describe('business_costs columns', () => {
  let db: PGlite;
  let id: string;

  const insert = (row: Record<string, unknown>) =>
    as(db, ALICE, async (tx) => {
      const cols = Object.keys(row);
      const { rows } = await tx.query<{ id: string }>(
        `insert into public.business_costs (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        Object.values(row),
      );
      return rows[0].id;
    });

  const stored = async () =>
    (await db.query<{ name: string; amount: string; paid_on: string; user_id: string }>(
      `select name, amount::text, paid_on::text, user_id from public.business_costs where id = $1`,
      [id],
    )).rows[0];

  beforeAll(async () => {
    db = await migratedDb();
  });

  beforeEach(async () => {
    await db.exec('truncate public.business_costs');
    id = await insert({ name: 'New printer ink', ...ROW });
  });

  it('lets the owner change the name, amount and date paid', async () => {
    const touched = await as(db, ALICE, async (tx) =>
      (await tx.query(
        `update public.business_costs set name = 'Printer ink', amount = 2750.5, paid_on = '2027-04-01' where id = $1`,
        [id],
      )).affectedRows,
    );
    expect(touched).toBe(1);
    expect(await stored()).toMatchObject({ name: 'Printer ink', amount: '2750.50', paid_on: '2027-04-01' });
  });

  it.each(['id', 'user_id', 'created_at'])('refuses any update of %s, even by the owner', async (column) => {
    const value = { id: '00000000-0000-0000-0000-000000000001', user_id: ALICE, created_at: '2020-01-01' }[column];
    await expect(
      as(db, ALICE, (tx) => tx.query(`update public.business_costs set ${column} = $1 where id = $2`, [value, id])),
    ).rejects.toThrow(/permission denied/);
    expect((await stored()).user_id).toBe(ALICE);
  });

  it.each([0, -150])('refuses an amount of %s', async (amount) => {
    await expect(insert({ name: 'Nothing', amount, paid_on: '2027-03-14' })).rejects.toThrow(/check constraint/);
  });

  it('keeps an amount to the centavo', async () => {
    id = await insert({ name: 'Tape', amount: 0.1 + 0.2, paid_on: '2027-03-14' });
    expect((await stored()).amount).toBe('0.30');
  });

  it.each(['', '   ', 'x'.repeat(121)])('refuses a name of %j', async (name) => {
    await expect(insert({ name, ...ROW })).rejects.toThrow(/check constraint/);
  });

  it('keeps the date paid as a calendar date', async () => {
    id = await insert({ name: 'Repairs', amount: 900, paid_on: '2027-01-31' });
    expect((await stored()).paid_on).toBe('2027-01-31');
  });

  it.each(['2027-02-30', '2027-13-01', 'next week'])('refuses a date paid of %j, which is no calendar date', async (paidOn) => {
    // Pins the column as a date: as text, these would be stored as typed.
    await expect(insert({ name: 'Repairs', amount: 900, paid_on: paidOn })).rejects.toThrow(/date|out of range/i);
  });
});
