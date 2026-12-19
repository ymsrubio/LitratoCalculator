import { describe, it, expect } from 'vitest';
import { calculate } from './calculate';
import { defaultState } from './persistence';
import {
  createRepository,
  readDataApiConfig,
  toIsoDate,
  type QuoteDraft,
  type Repository,
} from './repository';

const URL_BASE = 'https://ep-calm-tree-123.apirest.us-east-2.aws.neon.tech/neondb/rest/v1';

const inputs = defaultState();
const figures = calculate(inputs);
const draft: QuoteDraft = { name: '  Cruz wedding  ', eventDate: toIsoDate('2027-03-14')!, inputs, figures };

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: '0b0e0f7e-0000-4000-8000-000000000001',
    user_id: 'u1',
    name: 'Cruz wedding',
    event_date: '2027-03-14',
    mode: inputs.mode,
    inputs,
    gross_revenue: figures.grossRevenue,
    total_expenses: figures.totalExpenses,
    net_profit: figures.netProfit,
    profit_margin: figures.profitMargin,
    break_even_copies: figures.breakEvenCopies,
    breakdown: figures.breakdown,
    created_at: '2026-12-20T01:02:03.456+00:00',
    ...overrides,
  };
}

interface Call {
  url: string;
  init: RequestInit;
}

function setup(respond: () => Response | Promise<Response>, token: string | null = 'jwt-1') {
  const calls: Call[] = [];
  const repo: Repository = createRepository({
    url: URL_BASE,
    getToken: async () => token,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return respond();
    }) as unknown as typeof fetch,
  });
  return { repo, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('readDataApiConfig', () => {
  it('is ready for an https URL ending in /rest/v1, without a trailing slash', () => {
    expect(readDataApiConfig(`  ${URL_BASE}/ `)).toEqual({ kind: 'ready', url: URL_BASE });
  });

  it('allows http only for localhost', () => {
    expect(readDataApiConfig('http://localhost:3000/rest/v1').kind).toBe('ready');
    expect(readDataApiConfig('http://127.0.0.1/rest/v1').kind).toBe('ready');
    expect(readDataApiConfig('http://example.com/rest/v1').kind).toBe('invalid');
  });

  it('adds /rest/v1 when the URL stops at the database', () => {
    expect(readDataApiConfig(URL_BASE.replace(/\/rest\/v1$/, '/'))).toEqual({ kind: 'ready', url: URL_BASE });
  });

  it('is missing when blank and invalid when it names no database', () => {
    expect(readDataApiConfig(undefined)).toEqual({ kind: 'missing' });
    expect(readDataApiConfig('  ')).toEqual({ kind: 'missing' });
    expect(readDataApiConfig('not a url')).toEqual({ kind: 'invalid' });
    expect(readDataApiConfig('https://example.com')).toEqual({ kind: 'invalid' });
    expect(readDataApiConfig(`${URL_BASE}?x=1`)).toEqual({ kind: 'invalid' });
  });
});

describe('toIsoDate', () => {
  it('accepts real calendar dates', () => {
    expect(toIsoDate('2027-03-14')).toBe('2027-03-14');
    expect(toIsoDate('2028-02-29')).toBe('2028-02-29');
  });

  it('rejects impossible and malformed dates', () => {
    expect(toIsoDate('2026-02-30')).toBeNull();
    expect(toIsoDate('2027-02-29')).toBeNull();
    expect(toIsoDate('2026-13-01')).toBeNull();
    expect(toIsoDate('2026-1-1')).toBeNull();
    expect(toIsoDate('')).toBeNull();
    expect(toIsoDate('2026-03-14T00:00:00Z')).toBeNull();
  });
});

describe('saveQuote', () => {
  it('posts the Quote columns with the JWT and never a user id', async () => {
    const { repo, calls } = setup(() => json([row()], 201));
    const result = await repo.saveQuote(draft);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_BASE}/quotes`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({
      Authorization: 'Bearer jwt-1',
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    });
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toEqual({
      name: 'Cruz wedding',
      event_date: '2027-03-14',
      mode: inputs.mode,
      inputs,
      gross_revenue: figures.grossRevenue,
      total_expenses: figures.totalExpenses,
      net_profit: figures.netProfit,
      profit_margin: figures.profitMargin,
      break_even_copies: figures.breakEvenCopies,
      breakdown: figures.breakdown,
    });
    expect(body).not.toHaveProperty('user_id');
    expect(body).not.toHaveProperty('id');

    expect(result).toEqual({
      ok: true,
      value: {
        id: row().id,
        name: 'Cruz wedding',
        eventDate: '2027-03-14',
        createdAt: row().created_at,
        inputs,
        figures,
      },
    });
  });

  it('reports signed-out without any request when there is no token', async () => {
    const { repo, calls } = setup(() => json([row()]), null);
    expect(await repo.saveQuote(draft)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(await repo.listQuotes()).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(calls).toHaveLength(0);
  });

  it('maps a 401 to signed-out, other failures to rejected, and a thrown fetch to unreachable', async () => {
    expect((await setup(() => json({}, 401)).repo.saveQuote(draft))).toEqual({
      ok: false,
      error: { kind: 'signed-out' },
    });
    expect((await setup(() => json({}, 403)).repo.saveQuote(draft))).toEqual({
      ok: false,
      error: { kind: 'rejected', status: 403 },
    });
    expect((await setup(() => json({}, 500)).repo.saveQuote(draft))).toEqual({
      ok: false,
      error: { kind: 'rejected', status: 500 },
    });
    const offline = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await offline.repo.saveQuote(draft)).toEqual({ ok: false, error: { kind: 'unreachable' } });
  });

  it('treats a token lookup that throws as unreachable', async () => {
    const repo = createRepository({
      url: URL_BASE,
      getToken: async () => {
        throw new Error('auth down');
      },
      fetch: (() => {
        throw new Error('must not be called');
      }) as unknown as typeof fetch,
    });
    expect(await repo.listQuotes()).toEqual({ ok: false, error: { kind: 'unreachable' } });
  });

  it('reports invalid-response for a body that is not JSON or not one row', async () => {
    expect(await setup(() => new Response('<html>', { status: 201 })).repo.saveQuote(draft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
    expect(await setup(() => json([], 201)).repo.saveQuote(draft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
    expect(await setup(() => json({ id: 'x' }, 201)).repo.saveQuote(draft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
  });
});

describe('listQuotes', () => {
  it('asks for latest event date first and parses every row', async () => {
    const second = row({ id: 'q2', name: 'Mall weekend', event_date: '2027-01-02' });
    const { repo, calls } = setup(() => json([row(), second]));
    const result = await repo.listQuotes();

    expect(calls[0].url).toBe(`${URL_BASE}/quotes?select=*&order=event_date.desc,created_at.desc`);
    expect(calls[0].init.method).toBe('GET');
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer jwt-1', Accept: 'application/json' });
    expect(calls[0].init.headers).not.toHaveProperty('Prefer');
    expect(result.ok && result.value.map((q) => q.name)).toEqual(['Cruz wedding', 'Mall weekend']);
  });

  it('is an empty list when there are no Quotes', async () => {
    expect(await setup(() => json([])).repo.listQuotes()).toEqual({ ok: true, value: [] });
  });

  it('accepts numeric columns sent as strings', async () => {
    const { repo } = setup(() =>
      json([
        row({
          gross_revenue: String(figures.grossRevenue),
          net_profit: '-1250.50',
          break_even_copies: '40',
          breakdown: Object.fromEntries(
            Object.entries(figures.breakdown).map(([k, v]) => [k, String(v)]),
          ),
        }),
      ]),
    );
    const result = await repo.listQuotes();
    expect(result.ok && result.value[0].figures.netProfit).toBe(-1250.5);
    expect(result.ok && result.value[0].figures.breakEvenCopies).toBe(40);
    expect(result.ok && result.value[0].figures.breakdown).toEqual(figures.breakdown);
  });

  it.each([
    ['a missing id', { id: undefined }],
    ['an empty name', { name: '' }],
    ['an impossible event date', { event_date: '2026-02-30' }],
    ['an unknown mode', { mode: 'barter' }],
    ['inputs whose mode disagrees with the row', { mode: 'retail' }],
    ['inputs that are not an object', { inputs: 'nope' }],
    ['a bad created_at', { created_at: 'yesterday' }],
    ['a non-finite figure', { net_profit: 'abc' }],
    ['a null figure', { gross_revenue: null }],
    ['a breakdown missing a field', { breakdown: { photoSales: 1 } }],
    ['a breakdown field that is not a number', { breakdown: { ...figures.breakdown, staffCost: 'x' } }],
  ])('rejects the whole response when a row has %s', async (_label, overrides) => {
    const { repo } = setup(() => json([row(), row(overrides)]));
    expect(await repo.listQuotes()).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });
});
