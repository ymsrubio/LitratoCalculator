/**
 * Proves 0003_job_from_quote.sql against a real Postgres (issue #29,
 * ADR-0001): a Job links only to its own Account's Quote, a Quote becomes at
 * most one Job, a Quote with a Job is frozen, and no request may rewrite a
 * row's id, owner, creation time or link. Harness: db/rls-harness.ts.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, BOB, as, calculationRow, migratedDb } from './rls-harness.ts';

let db: PGlite;
let alicesQuote: string;
let bobsQuote: string;

async function insert(tx: Transaction, table: string, row: Record<string, unknown>, returning = '') {
  const cols = Object.keys(row);
  const { rows } = await tx.query<{ id: string; quote_id: string | null }>(
    `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})${returning}`,
    Object.values(row),
  );
  return rows[0];
}

const quote = (tx: Transaction, name: string) =>
  insert(tx, 'quotes', { name, ...calculationRow('event_date') }, ' returning id');

/** Logs a Job; with no RETURNING, so only the insert policies decide. */
const logJob = (tx: Transaction, quoteId: string | null, name = 'Cruz wedding (actual)') =>
  insert(tx, 'jobs', { name, quote_id: quoteId, ...calculationRow('job_date') });

const quoteRow = async (id: string) =>
  (await db.query<{ name: string; net_profit: string }>('select name, net_profit from public.quotes where id = $1', [id])).rows[0];

const affected = async (userId: string, sql: string, params: unknown[]) =>
  as(db, userId, async (tx) => (await tx.query(sql, params)).affectedRows);

beforeAll(async () => {
  db = await migratedDb();
});

beforeEach(async () => {
  await db.exec('truncate public.jobs, public.quotes');
  alicesQuote = (await as(db, ALICE, (tx) => quote(tx, 'Cruz wedding'))).id;
  bobsQuote = (await as(db, BOB, (tx) => quote(tx, 'Mall weekend'))).id;
});

describe('linking a Job to a Quote', () => {
  it('lets an Account log a Job from its own Quote', async () => {
    await as(db, ALICE, (tx) => logJob(tx, alicesQuote));
    const { rows } = await db.query<{ quote_id: string; user_id: string }>('select quote_id, user_id from public.jobs');
    expect(rows).toEqual([{ quote_id: alicesQuote, user_id: ALICE }]);
  });

  it("refuses a Job that names another Account's Quote", async () => {
    await expect(as(db, ALICE, (tx) => logJob(tx, bobsQuote))).rejects.toThrow(/row-level security/);
    expect((await db.query('select 1 from public.jobs')).rows).toHaveLength(0);
  });

  it('refuses a Job that names no real Quote', async () => {
    await expect(
      as(db, ALICE, (tx) => logJob(tx, '00000000-0000-4000-8000-000000000000')),
    ).rejects.toThrow(/row-level security|foreign key/);
  });

  it('turns a Quote into at most one Job', async () => {
    await as(db, ALICE, (tx) => logJob(tx, alicesQuote));
    await expect(as(db, ALICE, (tx) => logJob(tx, alicesQuote, 'Again'))).rejects.toThrow(/unique|duplicate/);
  });

  it('still logs a Job with no Quote', async () => {
    await as(db, ALICE, (tx) => logJob(tx, null));
    await as(db, ALICE, (tx) => logJob(tx, null, 'Another'));
    expect((await db.query('select 1 from public.jobs')).rows).toHaveLength(2);
  });
});

describe('a Quote that has become a Job', () => {
  beforeEach(async () => {
    await as(db, ALICE, (tx) => logJob(tx, alicesQuote));
  });

  it('can no longer be changed by its owner', async () => {
    expect(await affected(ALICE, `update public.quotes set name = 'Changed', net_profit = 1 where id = $1`, [alicesQuote])).toBe(0);
    expect(await quoteRow(alicesQuote)).toEqual({ name: 'Cruz wedding', net_profit: '10500' });
  });

  it('can no longer be deleted by its owner', async () => {
    expect(await affected(ALICE, 'delete from public.quotes where id = $1', [alicesQuote])).toBe(0);
    expect(await quoteRow(alicesQuote)).toBeDefined();
  });

  it('is not deleted even by a path that skips RLS', async () => {
    await expect(db.query('delete from public.quotes where id = $1', [alicesQuote])).rejects.toThrow(/foreign key/);
  });

  it('is untouched when its Job is changed', async () => {
    expect(await affected(ALICE, `update public.jobs set net_profit = 9000, name = 'Actual'`, [])).toBe(1);
    expect(await quoteRow(alicesQuote)).toEqual({ name: 'Cruz wedding', net_profit: '10500' });
  });

  it('can change and become a Job again once its Job is deleted', async () => {
    expect(await affected(ALICE, 'delete from public.jobs where quote_id = $1', [alicesQuote])).toBe(1);
    expect(await affected(ALICE, `update public.quotes set name = 'Cruz wedding v2' where id = $1`, [alicesQuote])).toBe(1);
    await as(db, ALICE, (tx) => logJob(tx, alicesQuote));
    expect((await db.query('select 1 from public.jobs where quote_id = $1', [alicesQuote])).rows).toHaveLength(1);
  });

  it("leaves the owner's other Quotes free to change", async () => {
    const other = (await as(db, ALICE, (tx) => quote(tx, 'Reyes debut'))).id;
    expect(await affected(ALICE, `update public.quotes set name = 'Reyes 18th' where id = $1`, [other])).toBe(1);
    expect(await affected(ALICE, 'delete from public.quotes where id = $1', [other])).toBe(1);
  });
});

describe('columns no request may rewrite', () => {
  let alicesJob: string;

  beforeEach(async () => {
    await as(db, ALICE, (tx) => logJob(tx, null));
    alicesJob = (await db.query<{ id: string }>('select id from public.jobs')).rows[0].id;
  });

  it.each([
    ['quotes', 'id', () => '00000000-0000-4000-8000-000000000001'],
    ['quotes', 'user_id', () => BOB],
    ['quotes', 'created_at', () => '2000-01-01T00:00:00Z'],
    ['jobs', 'id', () => '00000000-0000-4000-8000-000000000002'],
    ['jobs', 'user_id', () => BOB],
    ['jobs', 'created_at', () => '2000-01-01T00:00:00Z'],
    ['jobs', 'quote_id', () => alicesQuote],
  ])('refuses an update of %s.%s, even by the owner', async (table, column, value) => {
    const id = table === 'quotes' ? alicesQuote : alicesJob;
    await expect(
      as(db, ALICE, (tx) => tx.query(`update public.${table} set ${column} = $1 where id = $2`, [value(), id])),
    ).rejects.toThrow(/permission denied/);
  });

  it('still lets the owner update the content columns', async () => {
    expect(await affected(ALICE, `update public.jobs set name = 'Actual', job_date = '2027-03-15' where id = $1`, [alicesJob])).toBe(1);
  });

  it('refuses rewriting a Quote id even on a path that skips the grants', async () => {
    await as(db, ALICE, (tx) => logJob(tx, alicesQuote, 'Linked'));
    await expect(
      db.query(`update public.quotes set id = '00000000-0000-4000-8000-000000000003' where id = $1`, [alicesQuote]),
    ).rejects.toThrow(/foreign key/);
  });
});

// Each rule must hold on its own, so pin the restrictive policies as written.
it('pins the link and freeze policies, for signed-in requests only', async () => {
  const { rows } = await db.query<{ tablename: string; policyname: string; cmd: string; roles: string; qual: string | null; with_check: string | null }>(
    `select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies
     where schemaname = 'public' and permissive = 'RESTRICTIVE' order by tablename, cmd`,
  );
  const byName = Object.fromEntries(rows.map((r) => [r.policyname, r]));
  expect(Object.keys(byName).sort()).toEqual([
    'jobs_quote_is_own_insert',
    'jobs_quote_is_own_update',
    'quotes_not_logged_delete',
    'quotes_not_logged_update',
  ]);
  for (const r of rows) expect(r.roles).toMatch(/^\{?authenticated\}?$/);
  const ownQuote = /quote_id IS NULL[\s\S]*EXISTS[\s\S]*q\.id = jobs\.quote_id[\s\S]*q\.user_id = \(\s*SELECT auth\.user_id\(\)/i;
  expect(byName.jobs_quote_is_own_insert).toMatchObject({ cmd: 'INSERT' });
  expect(byName.jobs_quote_is_own_insert.with_check).toMatch(ownQuote);
  expect(byName.jobs_quote_is_own_update).toMatchObject({ cmd: 'UPDATE' });
  expect(byName.jobs_quote_is_own_update.with_check).toMatch(ownQuote);
  const notLogged = /^\(NOT \(EXISTS \( SELECT 1\s+FROM jobs j\s+WHERE \(j\.quote_id = quotes\.id\)\)\)\)$/i;
  expect(byName.quotes_not_logged_update).toMatchObject({ cmd: 'UPDATE' });
  expect(byName.quotes_not_logged_update.qual).toMatch(notLogged);
  expect(byName.quotes_not_logged_delete).toMatchObject({ cmd: 'DELETE' });
  expect(byName.quotes_not_logged_delete.qual).toMatch(notLogged);
});

describe('correcting or deleting a Job from a Quote (issue #19)', () => {
  let alicesJob: string;

  beforeEach(async () => {
    await as(db, ALICE, (tx) => logJob(tx, alicesQuote));
    alicesJob = (await db.query<{ id: string }>('select id from public.jobs')).rows[0].id;
  });

  const jobRow = async () =>
    (await db.query<{ name: string; mode: string; net_profit: string; quote_id: string }>(
      'select name, mode, net_profit, quote_id from public.jobs where id = $1',
      [alicesJob],
    )).rows[0];

  it('lets the owner rewrite every column the app sends, in another Mode, keeping the link and the Quote', async () => {
    // The same columns as `updateJob` in src/lib/repository.ts.
    const changes = { name: 'Cruz wedding (fixed)', ...calculationRow('job_date', 'retail'), net_profit: 9000 };
    const cols = Object.keys(changes);
    const sql = `update public.jobs set ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} where id = $${cols.length + 1}`;
    expect(await affected(ALICE, sql, [...Object.values(changes), alicesJob])).toBe(1);
    expect(await jobRow()).toEqual({ name: 'Cruz wedding (fixed)', mode: 'retail', net_profit: '9000', quote_id: alicesQuote });
    expect(await quoteRow(alicesQuote)).toEqual({ name: 'Cruz wedding', net_profit: '10500' });
  });

  it("does not let another Account correct or delete it", async () => {
    expect(await affected(BOB, `update public.jobs set net_profit = 1 where id = $1`, [alicesJob])).toBe(0);
    expect(await affected(BOB, 'delete from public.jobs where id = $1', [alicesJob])).toBe(0);
    expect(await jobRow()).toMatchObject({ net_profit: '10500', quote_id: alicesQuote });
  });

  it('returns its Quote, unchanged, to being a Quote with no Job when deleted', async () => {
    expect(await affected(ALICE, 'delete from public.jobs where id = $1', [alicesJob])).toBe(1);
    expect(await quoteRow(alicesQuote)).toEqual({ name: 'Cruz wedding', net_profit: '10500' });
    expect((await db.query('select 1 from public.jobs where quote_id = $1', [alicesQuote])).rows).toHaveLength(0);
  });
});
