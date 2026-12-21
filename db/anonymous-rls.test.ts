/**
 * A Data API request with no JWT runs as `anonymous`. No table may be
 * readable or writable by it at all, not merely filtered to nothing by RLS
 * (0002_jobs.sql and 0004_business_costs.sql revoke it explicitly). The harness grants `anonymous`
 * everything by default first, so these fail if the revoke is removed.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { ALICE, as, asAnonymous, calculationRow, migratedDb } from './rls-harness.ts';

const TABLES = [
  { table: 'quotes', row: calculationRow('event_date') },
  { table: 'jobs', row: calculationRow('job_date') },
  { table: 'business_costs', row: { amount: 2500, paid_on: '2027-03-14' } },
];

let db: PGlite;

function insert(tx: Transaction, table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
  return tx.query(`insert into public.${table} (${columns.join(', ')}) values (${placeholders})`, Object.values(row));
}

beforeAll(async () => {
  db = await migratedDb();
  for (const { table, row } of TABLES) {
    await as(db, ALICE, (tx) => insert(tx, table, { name: 'Cruz wedding', ...row }));
  }
});

describe.each(TABLES)('anonymous access to $table', ({ table, row: columns }) => {
  it('cannot read', async () => {
    await expect(asAnonymous(db, (tx) => tx.query(`select * from public.${table}`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('cannot insert, even naming an owner', async () => {
    const row = { name: 'Planted', user_id: ALICE, ...columns };
    await expect(asAnonymous(db, (tx) => insert(tx, table, row))).rejects.toThrow(/permission denied/);
  });

  it('cannot update or delete', async () => {
    await expect(asAnonymous(db, (tx) => tx.query(`update public.${table} set name = 'x'`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asAnonymous(db, (tx) => tx.query(`delete from public.${table}`))).rejects.toThrow(
      /permission denied/,
    );
    const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`);
    expect(rows[0].n).toBe(1);
  });
});
