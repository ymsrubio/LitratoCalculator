/**
 * Proves the quotes table's Row-Level Security against a real Postgres
 * (PGlite: Postgres compiled to WASM, running in-process), not a mock.
 * Issue #17 and ADR-0001: a missing policy is a data breach, so the policies
 * are tested with the same SQL file that is applied to Neon.
 *
 * Neon's Data API runs every signed-in request as the `authenticated` role,
 * with pg_session_jwt's `auth.user_id()` returning the JWT's `sub`. PGlite has
 * no pg_session_jwt, so this file stands in a function of the same name that
 * reads the user id from a transaction-local setting. Everything else, the
 * migration included, is the real thing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

const migration = readFileSync(
  fileURLToPath(new URL('./migrations/0001_quotes.sql', import.meta.url)),
  'utf8',
);

const ALICE = 'user-alice';
const BOB = 'user-bob';

let db: PGlite;

/** What Neon provides before any migration of ours runs. */
const NEON_PRELUDE = `
  create role authenticated nologin;
  create schema auth;
  create function auth.user_id() returns text language sql stable as $$
    select nullif(current_setting('test.jwt_sub', true), '')
  $$;
  grant usage on schema auth to authenticated;
  grant usage on schema public to authenticated;
`;

/**
 * Runs `work` exactly as a Data API request from `userId` would run: as the
 * `authenticated` role, with that user's id as the JWT subject. A null user
 * is a request with no subject. The transaction always rolls back on error.
 */
async function as<T>(userId: string | null, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('test.jwt_sub', $1, true)`, [userId ?? '']);
    await tx.exec('set local role authenticated');
    return work(tx);
  });
}

const inputsFor = (mode: string) => JSON.stringify({ mode, rentalPrice: 15000 });

/**
 * Inserts a Quote with `RETURNING`, which Postgres also checks against the
 * select policy. Use `plantQuote` when only the insert policy may decide.
 */
async function insertQuote(tx: Transaction, name: string, overrides: Record<string, unknown> = {}) {
  return (await writeQuote(tx, name, overrides, ' returning id, user_id'))[0];
}

async function plantQuote(tx: Transaction, name: string, overrides: Record<string, unknown>) {
  await writeQuote(tx, name, overrides, '');
}

async function writeQuote(
  tx: Transaction,
  name: string,
  overrides: Record<string, unknown>,
  returning: string,
) {
  const row: Record<string, unknown> = {
    name,
    event_date: '2027-03-14',
    mode: 'package',
    inputs: inputsFor('package'),
    gross_revenue: 15000,
    total_expenses: 4500,
    net_profit: 10500,
    profit_margin: 70,
    breakdown: '{}',
    ...overrides,
  };
  const columns = Object.keys(row);
  const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await tx.query<{ id: string; user_id: string }>(
    `insert into public.quotes (${columns.join(', ')}) values (${placeholders})${returning}`,
    Object.values(row),
  );
  return rows;
}

async function count(tx: Pick<Transaction, 'query'>, where = 'true', params: unknown[] = []) {
  const { rows } = await tx.query<{ n: number }>(
    `select count(*)::int as n from public.quotes where ${where}`,
    params,
  );
  return rows[0].n;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(NEON_PRELUDE);
  await db.exec(migration);
});

let aliceQuote: string;

beforeEach(async () => {
  await db.exec('truncate public.quotes');
  aliceQuote = (await as(ALICE, (tx) => insertQuote(tx, 'Cruz wedding'))).id;
  await as(BOB, (tx) => insertQuote(tx, 'Mall weekend'));
});

describe('quotes RLS', () => {
  it('stamps a new Quote with its creator, taken from the JWT', async () => {
    const own = await as(ALICE, (tx) => insertQuote(tx, 'Reyes debut'));
    expect(own.user_id).toBe(ALICE);
  });

  it('lets an Account read only its own Quotes', async () => {
    const names = await as(ALICE, async (tx) =>
      (await tx.query<{ name: string }>('select name from public.quotes order by name')).rows.map((r) => r.name),
    );
    expect(names).toEqual(['Cruz wedding']);
    expect(await as(BOB, (tx) => count(tx, 'id = $1', [aliceQuote]))).toBe(0);
  });

  it("does not let one Account update another's Quote", async () => {
    const updated = await as(BOB, async (tx) =>
      (await tx.query(`update public.quotes set name = 'mine now' where id = $1`, [aliceQuote])).affectedRows,
    );
    expect(updated).toBe(0);
    const { rows } = await db.query<{ name: string }>('select name from public.quotes where id = $1', [aliceQuote]);
    expect(rows[0].name).toBe('Cruz wedding');
  });

  it("does not let one Account delete another's Quote", async () => {
    const deleted = await as(BOB, async (tx) =>
      (await tx.query('delete from public.quotes where id = $1', [aliceQuote])).affectedRows,
    );
    expect(deleted).toBe(0);
    expect(await count(db, 'id = $1', [aliceQuote])).toBe(1);
  });

  it('does not let an Account insert a Quote owned by someone else', async () => {
    await expect(as(BOB, (tx) => plantQuote(tx, 'Planted', { user_id: ALICE }))).rejects.toThrow(
      /row-level security/,
    );
    expect(await count(db, 'name = $1', ['Planted'])).toBe(0);
  });

  it('does not let an Account hand its own Quote to someone else', async () => {
    const own = await as(ALICE, (tx) => count(tx));
    expect(own).toBe(1);
    await expect(
      as(ALICE, (tx) => tx.query('update public.quotes set user_id = $1 where id = $2', [BOB, aliceQuote])),
    ).rejects.toThrow(/row-level security/);
  });

  it('lets an Account update and delete its own Quote', async () => {
    const updated = await as(ALICE, async (tx) =>
      (await tx.query(`update public.quotes set name = 'Cruz–Santos wedding' where id = $1`, [aliceQuote])).affectedRows,
    );
    expect(updated).toBe(1);
    const deleted = await as(ALICE, async (tx) =>
      (await tx.query('delete from public.quotes where id = $1', [aliceQuote])).affectedRows,
    );
    expect(deleted).toBe(1);
  });

  it('gives a request with no user nothing to read and nothing to write', async () => {
    expect(await as(null, (tx) => count(tx))).toBe(0);
    await expect(as(null, (tx) => plantQuote(tx, 'Nobody', {}))).rejects.toThrow(/row-level security/);
  });

  // Postgres also applies the select policy to the rows an UPDATE or DELETE
  // touches, so the behaviour tests above still pass if only the update or
  // delete policy is loosened. Each policy must hold on its own, so pin them.
  it('scopes every command to the owner in its own policy, for signed-in requests only', async () => {
    const { rows } = await db.query<{ cmd: string; roles: string[] | string; qual: string | null; with_check: string | null }>(
      `select cmd, roles, qual, with_check from pg_policies
       where schemaname = 'public' and tablename = 'quotes' order by cmd`,
    );
    const owner = /^\(\(?\s*SELECT auth\.user_id\(\) AS user_id\)?\s*= user_id\)$/i;
    const byCmd = Object.fromEntries(rows.map((r) => [r.cmd, r]));
    expect(Object.keys(byCmd).sort()).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
    for (const row of rows) expect(String(row.roles)).toMatch(/^\{?authenticated\}?$/);
    expect(byCmd.SELECT.qual).toMatch(owner);
    expect(byCmd.INSERT.with_check).toMatch(owner);
    expect(byCmd.UPDATE.qual).toMatch(owner);
    expect(byCmd.UPDATE.with_check).toMatch(owner);
    expect(byCmd.DELETE.qual).toMatch(owner);
  });

  it('rejects a Quote whose stored inputs disagree with its Mode', async () => {
    await expect(
      as(ALICE, (tx) => insertQuote(tx, 'Mismatch', { inputs: inputsFor('retail') })),
    ).rejects.toThrow(/check constraint/);
  });
});
