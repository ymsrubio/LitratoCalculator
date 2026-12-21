/**
 * Shared harness for the RLS tests in db/*-rls.test.ts (ADR-0001: a missing
 * policy is a data breach, so every table holding user data is tested against
 * a real Postgres with the same SQL files that are applied to Neon).
 *
 * PGlite is Postgres compiled to WASM, running in-process. Neon's Data API
 * runs every signed-in request as the `authenticated` role, with
 * pg_session_jwt's `auth.user_id()` returning the JWT's `sub`, and every
 * request without a JWT as `anonymous`. PGlite has no pg_session_jwt, so the
 * prelude stands in a function of the same name that reads the user id from a
 * transaction-local setting. Everything else, every migration included, is
 * the real thing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

export const ALICE = 'user-alice';
export const BOB = 'user-bob';

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

/**
 * What Neon provides before any migration of ours runs. The default privilege
 * stands in for any grant Neon might give `anonymous` on new tables, so the
 * tests prove the migrations take access away rather than never granting it.
 */
const NEON_PRELUDE = `
  create role authenticated nologin;
  create role anonymous nologin;
  create schema auth;
  create function auth.user_id() returns text language sql stable as $$
    select nullif(current_setting('test.jwt_sub', true), '')
  $$;
  grant usage on schema auth to authenticated, anonymous;
  grant usage on schema public to authenticated, anonymous;
  alter default privileges in schema public grant all on tables to anonymous;
`;

/** A fresh database with Neon's prelude and every migration, in file order. */
export async function migratedDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(NEON_PRELUDE);
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS_DIR}${file}`, 'utf8'));
  }
  return db;
}

/**
 * Runs `work` exactly as a Data API request from `userId` would run: as the
 * `authenticated` role, with that user's id as the JWT subject. A null user
 * is a signed-in-role request with no subject. Rolls back on error.
 */
export function as<T>(db: PGlite, userId: string | null, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('test.jwt_sub', $1, true)`, [userId ?? '']);
    await tx.exec('set local role authenticated');
    return work(tx);
  });
}

/** Runs `work` as a Data API request that carries no JWT at all. */
export function asAnonymous<T>(db: PGlite, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec('set local role anonymous');
    return work(tx);
  });
}

/** The columns a saved calculation (a Quote or a Job) needs, for one Mode. */
export function calculationRow(dateColumn: string, mode = 'package'): Record<string, unknown> {
  return {
    [dateColumn]: '2027-03-14',
    mode,
    inputs: JSON.stringify({ mode, rentalPrice: 15000 }),
    gross_revenue: 15000,
    total_expenses: 4500,
    net_profit: 10500,
    profit_margin: 70,
    breakdown: '{}',
  };
}

export interface OwnerOnlyTable {
  /** e.g. `quotes`; the record is called `noun` in test names. */
  table: string;
  noun: string;
  /** The table's own date column, e.g. `event_date` or `job_date`. */
  dateColumn: string;
  /**
   * The columns of one row besides `name`, for a table that isn't a saved
   * calculation (e.g. a Business Cost). Defaults to `calculationRow(dateColumn)`,
   * which also adds the Mode-mismatch check.
   */
  row?: Record<string, unknown>;
}

/**
 * The isolation suite every table holding a user's calculations must pass:
 * no cross-Account read, update, delete or insert, and each policy pinned in
 * pg_policies. Call it at the top level of a *-rls.test.ts file.
 */
export function describeOwnerOnlyTable({ table, noun, dateColumn, row: customRow }: OwnerOnlyTable) {
  let db: PGlite;
  let aliceRow: string;

  async function write(tx: Transaction, name: string, overrides: Record<string, unknown>, returning: string) {
    const row: Record<string, unknown> = { name, ...(customRow ?? calculationRow(dateColumn)), ...overrides };
    const columns = Object.keys(row);
    const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await tx.query<{ id: string; user_id: string }>(
      `insert into public.${table} (${columns.join(', ')}) values (${placeholders})${returning}`,
      Object.values(row),
    );
    return rows;
  }

  /** Inserts with `RETURNING`, which Postgres also checks against the select policy. */
  const insert = async (tx: Transaction, name: string, overrides: Record<string, unknown> = {}) =>
    (await write(tx, name, overrides, ' returning id, user_id'))[0];

  /** Inserts with no `RETURNING`, so only the insert policy decides. */
  const plant = async (tx: Transaction, name: string, overrides: Record<string, unknown> = {}) => {
    await write(tx, name, overrides, '');
  };

  async function count(tx: Pick<Transaction, 'query'>, where = 'true', params: unknown[] = []) {
    const { rows } = await tx.query<{ n: number }>(
      `select count(*)::int as n from public.${table} where ${where}`,
      params,
    );
    return rows[0].n;
  }

  beforeAll(async () => {
    db = await migratedDb();
  });

  beforeEach(async () => {
    await db.exec(`truncate public.${table} cascade`);
    aliceRow = (await as(db, ALICE, (tx) => insert(tx, 'Cruz wedding'))).id;
    await as(db, BOB, (tx) => insert(tx, 'Mall weekend'));
  });

  describe(`${table} RLS`, () => {
    it(`stamps a new ${noun} with its creator, taken from the JWT`, async () => {
      const own = await as(db, ALICE, (tx) => insert(tx, 'Reyes debut'));
      expect(own.user_id).toBe(ALICE);
    });

    it(`lets an Account read only its own ${noun}s`, async () => {
      const names = await as(db, ALICE, async (tx) =>
        (await tx.query<{ name: string }>(`select name from public.${table} order by name`)).rows.map((r) => r.name),
      );
      expect(names).toEqual(['Cruz wedding']);
      expect(await as(db, BOB, (tx) => count(tx, 'id = $1', [aliceRow]))).toBe(0);
    });

    it(`does not let one Account update another's ${noun}`, async () => {
      const updated = await as(db, BOB, async (tx) =>
        (await tx.query(`update public.${table} set name = 'mine now' where id = $1`, [aliceRow])).affectedRows,
      );
      expect(updated).toBe(0);
      const { rows } = await db.query<{ name: string }>(`select name from public.${table} where id = $1`, [aliceRow]);
      expect(rows[0].name).toBe('Cruz wedding');
    });

    it(`does not let one Account delete another's ${noun}`, async () => {
      const deleted = await as(db, BOB, async (tx) =>
        (await tx.query(`delete from public.${table} where id = $1`, [aliceRow])).affectedRows,
      );
      expect(deleted).toBe(0);
      expect(await count(db, 'id = $1', [aliceRow])).toBe(1);
    });

    it(`does not let an Account insert a ${noun} owned by someone else`, async () => {
      await expect(as(db, BOB, (tx) => plant(tx, 'Planted', { user_id: ALICE }))).rejects.toThrow(
        /row-level security/,
      );
      expect(await count(db, 'name = $1', ['Planted'])).toBe(0);
    });

    it(`does not let an Account hand its own ${noun} to someone else`, async () => {
      expect(await as(db, ALICE, (tx) => count(tx))).toBe(1);
      await expect(
        as(db, ALICE, (tx) => tx.query(`update public.${table} set user_id = $1 where id = $2`, [BOB, aliceRow])),
      ).rejects.toThrow(/permission denied|row-level security/);
    });

    it(`lets an Account update and delete its own ${noun}`, async () => {
      const updated = await as(db, ALICE, async (tx) =>
        (await tx.query(`update public.${table} set name = 'Cruz–Santos wedding' where id = $1`, [aliceRow])).affectedRows,
      );
      expect(updated).toBe(1);
      const deleted = await as(db, ALICE, async (tx) =>
        (await tx.query(`delete from public.${table} where id = $1`, [aliceRow])).affectedRows,
      );
      expect(deleted).toBe(1);
    });

    it('gives a request with no user nothing to read and nothing to write', async () => {
      expect(await as(db, null, (tx) => count(tx))).toBe(0);
      await expect(as(db, null, (tx) => plant(tx, 'Nobody'))).rejects.toThrow(/row-level security/);
    });

    // Postgres also applies the select policy to the rows an UPDATE or DELETE
    // touches, so the behaviour tests above still pass if only the update or
    // delete policy is loosened. Each policy must hold on its own, so pin them.
    it('scopes every command to the owner in its own policy, for signed-in requests only', async () => {
      const { rows } = await db.query<{ cmd: string; roles: string[] | string; qual: string | null; with_check: string | null }>(
        `select cmd, roles, qual, with_check from pg_policies
         where schemaname = 'public' and tablename = $1 and permissive = 'PERMISSIVE' order by cmd`,
        [table],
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

    it('keeps RLS switched on', async () => {
      const { rows } = await db.query<{ on: boolean }>(
        `select relrowsecurity as on from pg_class where oid = $1::regclass`,
        [`public.${table}`],
      );
      expect(rows[0].on).toBe(true);
    });

    if (!customRow) {
      it(`rejects a ${noun} whose stored inputs disagree with its Mode`, async () => {
        await expect(
          as(db, ALICE, (tx) => insert(tx, 'Mismatch', { inputs: JSON.stringify({ mode: 'retail' }) })),
        ).rejects.toThrow(/check constraint/);
      });
    }
  });
}
