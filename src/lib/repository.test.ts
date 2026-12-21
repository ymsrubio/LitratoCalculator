import { describe, it, expect } from 'vitest';
import { calculate } from './calculate';
import { defaultState } from './persistence';
import {
  createRepository,
  readDataApiConfig,
  toIsoDate,
  type BusinessCostDraft,
  type JobDraft,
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
    ['a breakdown that is not an object', { breakdown: 'none' }],
    ['a breakdown field that is not a number', { breakdown: { ...figures.breakdown, staffCost: 'x' } }],
  ])('skips a row with %s and keeps the rest', async (_label, overrides) => {
    const { repo } = setup(() => json([row(), row({ id: 'q2', ...overrides }), row({ id: 'q3', name: 'Mall weekend' })]));
    const result = await repo.listQuotes();
    expect(result.ok && result.value.map((q) => q.id)).toEqual([row().id, 'q3']);
  });

  it('reads a missing or null breakdown field as 0, so older Quotes survive a new field', async () => {
    const older: Record<string, unknown> = { ...figures.breakdown, printsCost: null };
    delete older.staffCost;
    const { repo } = setup(() => json([row({ breakdown: older })]));
    const result = await repo.listQuotes();
    expect(result.ok && result.value[0].figures.breakdown).toEqual({ ...figures.breakdown, staffCost: 0, printsCost: 0 });
  });

  it('is an invalid response only when the body is not a list', async () => {
    expect(await setup(() => json({ rows: [] })).repo.listQuotes()).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
  });
});

const jobDraft: JobDraft = { name: ' Reyes debut ', jobDate: toIsoDate('2026-12-19')!, inputs, figures };

function jobRow(overrides: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = { ...row({ id: 'j1', name: 'Reyes debut' }), job_date: '2026-12-19' };
  delete base.event_date;
  return { ...base, ...overrides };
}

describe('saveJob', () => {
  it('posts the Job columns, with its date and no Quote, the JWT and never a user id', async () => {
    const { repo, calls } = setup(() => json([jobRow()], 201));
    const result = await repo.saveJob(jobDraft);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_BASE}/jobs`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({
      Authorization: 'Bearer jwt-1',
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    });
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toEqual({
      name: 'Reyes debut',
      job_date: '2026-12-19',
      mode: inputs.mode,
      inputs,
      gross_revenue: figures.grossRevenue,
      total_expenses: figures.totalExpenses,
      net_profit: figures.netProfit,
      profit_margin: figures.profitMargin,
      break_even_copies: figures.breakEvenCopies,
      breakdown: figures.breakdown,
    });
    for (const key of ['user_id', 'id', 'quote_id', 'event_date']) expect(body).not.toHaveProperty(key);

    expect(result).toEqual({
      ok: true,
      value: { id: 'j1', name: 'Reyes debut', jobDate: '2026-12-19', createdAt: row().created_at, inputs, figures, quoteId: null },
    });
  });

  it('keeps every input, custom rows included', async () => {
    const withRows = {
      ...inputs,
      miscFees: [{ id: 'm1', name: 'Parking', type: 'flat' as const, amount: 250, unitCount: 0, unitPrice: 0 }],
      revenueItems: [{ id: 'r1', name: 'Magnets', type: 'unit' as const, amount: 0, unitCount: 20, unitPrice: 50 }],
    };
    const { repo, calls } = setup(() => json([jobRow({ inputs: withRows })], 201));
    const result = await repo.saveJob({ ...jobDraft, inputs: withRows, figures: calculate(withRows) });
    expect(JSON.parse(calls[0].init.body as string).inputs).toEqual(withRows);
    expect(result.ok && result.value.inputs).toEqual(withRows);
  });

  it('maps failures the same way a Quote save does', async () => {
    expect(await setup(() => json({}, 401)).repo.saveJob(jobDraft)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(await setup(() => json({}, 503)).repo.saveJob(jobDraft)).toEqual({
      ok: false,
      error: { kind: 'rejected', status: 503 },
    });
    expect(await setup(() => json([jobRow()]), null).repo.saveJob(jobDraft)).toEqual({
      ok: false,
      error: { kind: 'signed-out' },
    });
    expect(await setup(() => json([], 201)).repo.saveJob(jobDraft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
    // A Quote row has no job_date, so it is not what a Job save promised.
    expect(await setup(() => json([row()], 201)).repo.saveJob(jobDraft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
  });
});

describe('listJobs', () => {
  it('asks for latest Job date first and skips unreadable rows', async () => {
    const { repo, calls } = setup(() => json([jobRow(), jobRow({ id: 'j2', job_date: 'soon' }), jobRow({ id: 'j3' })]));
    const result = await repo.listJobs();
    expect(calls[0].url).toBe(`${URL_BASE}/jobs?select=*&order=job_date.desc,created_at.desc`);
    expect(calls[0].init.method).toBe('GET');
    expect(result.ok && result.value.map((j) => j.id)).toEqual(['j1', 'j3']);
  });

  it('reads a missing breakdown field as 0', async () => {
    const { repo } = setup(() => json([jobRow({ breakdown: { photoSales: 5 } })]));
    const result = await repo.listJobs();
    expect(result.ok && result.value[0].figures.breakdown.photoSales).toBe(5);
    expect(result.ok && result.value[0].figures.breakdown.staffCost).toBe(0);
  });
});

describe('updateQuote', () => {
  const id = row().id;

  it('patches that one Quote by id with the new columns, the JWT, and never a user id', async () => {
    const { repo, calls } = setup(() => json([row({ name: 'Cruz–Santos wedding' })]));
    const result = await repo.updateQuote(id, { ...draft, name: 'Cruz–Santos wedding' });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_BASE}/quotes?id=eq.${id}`);
    expect(calls[0].init.method).toBe('PATCH');
    expect(calls[0].init.headers).toMatchObject({
      Authorization: 'Bearer jwt-1',
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    });
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ name: 'Cruz–Santos wedding', event_date: '2027-03-14', mode: inputs.mode, net_profit: figures.netProfit });
    expect(body).not.toHaveProperty('user_id');
    expect(body).not.toHaveProperty('id');
    expect(result.ok && result.value.name).toBe('Cruz–Santos wedding');
  });

  it('escapes the id so it can only ever name one row', async () => {
    const { repo, calls } = setup(() => json([]));
    await repo.updateQuote('x&user_id=eq.someone', draft);
    expect(calls[0].url).toBe(`${URL_BASE}/quotes?id=eq.x%26user_id%3Deq.someone`);
  });

  it('is not-found, and never a new Quote, when no row comes back', async () => {
    expect(await setup(() => json([])).repo.updateQuote(id, draft)).toEqual({ ok: false, error: { kind: 'not-found' } });
  });

  it('reports invalid-response for more than one row or an unreadable row', async () => {
    expect(await setup(() => json([row(), row()])).repo.updateQuote(id, draft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
    expect(await setup(() => json([row({ mode: 'barter' })])).repo.updateQuote(id, draft)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
  });

  it('maps signed-out and network failures like a save', async () => {
    expect(await setup(() => json([row()]), null).repo.updateQuote(id, draft)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(await setup(() => json({}, 401)).repo.updateQuote(id, draft)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    const offline = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await offline.repo.updateQuote(id, draft)).toEqual({ ok: false, error: { kind: 'unreachable' } });
  });
});

describe('deleteQuote', () => {
  const id = row().id;

  it('deletes that one Quote by id and asks only for its id back', async () => {
    const { repo, calls } = setup(() => json([{ id }]));
    expect(await repo.deleteQuote(id)).toEqual({ ok: true, value: { id } });
    expect(calls[0].url).toBe(`${URL_BASE}/quotes?id=eq.${id}&select=id`);
    expect(calls[0].init.method).toBe('DELETE');
    expect(calls[0].init.body).toBeUndefined();
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer jwt-1', Prefer: 'return=representation' });
  });

  it('is not-found when nothing was deleted', async () => {
    expect(await setup(() => json([])).repo.deleteQuote(id)).toEqual({ ok: false, error: { kind: 'not-found' } });
  });

  it('reports invalid-response when a different row comes back', async () => {
    expect(await setup(() => json([{ id: 'other' }])).repo.deleteQuote(id)).toEqual({
      ok: false,
      error: { kind: 'invalid-response' },
    });
  });

  it('sends nothing when signed out', async () => {
    const { repo, calls } = setup(() => json([{ id }]), null);
    expect(await repo.deleteQuote(id)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(calls).toHaveLength(0);
  });
});

describe('Business Costs', () => {
  const ID = '0b0e0f7e-0000-4000-8000-0000000000c1';
  const costDraft: BusinessCostDraft = { name: '  Printer repair  ', amount: 0.1 + 2499.2, paidOn: toIsoDate('2026-12-03')! };
  const costRow = (overrides: Record<string, unknown> = {}) => ({
    id: ID,
    user_id: 'u1',
    name: 'Printer repair',
    amount: '2499.30',
    paid_on: '2026-12-03',
    created_at: '2026-12-20T01:02:03.456+00:00',
    ...overrides,
  });
  const parsed = { id: ID, name: 'Printer repair', amount: 2499.3, paidOn: '2026-12-03', createdAt: '2026-12-20T01:02:03.456+00:00' };

  it('posts the name, amount to the centavo and date paid, with the JWT and never a user id', async () => {
    const { repo, calls } = setup(() => json([costRow()], 201));
    expect(await repo.saveBusinessCost(costDraft)).toEqual({ ok: true, value: parsed });
    expect(calls[0].url).toBe(`${URL_BASE}/business_costs`);
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-1');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ name: 'Printer repair', amount: 2499.3, paid_on: '2026-12-03' });
  });

  it('lists latest date paid first and skips unreadable rows', async () => {
    const { repo, calls } = setup(() =>
      json([
        costRow(),
        costRow({ id: 'b', amount: 0 }),
        costRow({ id: 'c', amount: 'lots' }),
        costRow({ id: 'd', paid_on: '2026-02-30' }),
        costRow({ id: 'e', name: '' }),
        costRow({ id: 'f', amount: 150, paid_on: '2026-11-30' }),
      ]),
    );
    const result = await repo.listBusinessCosts();
    expect(calls[0].url).toBe(`${URL_BASE}/business_costs?select=*&order=paid_on.desc,created_at.desc`);
    expect(result.ok && result.value.map((c) => [c.id, c.amount])).toEqual([[ID, 2499.3], ['f', 150]]);
    expect(await setup(() => json({})).repo.listBusinessCosts()).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it('patches one Business Cost by id and is not-found when nothing comes back', async () => {
    const { repo, calls } = setup(() => json([costRow({ name: 'Ink' })]));
    const result = await repo.updateBusinessCost(ID, { ...costDraft, name: 'Ink' });
    expect(result.ok && result.value.name).toBe('Ink');
    expect(calls[0].url).toBe(`${URL_BASE}/business_costs?id=eq.${ID}`);
    expect(calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(calls[0].init.body as string)).not.toHaveProperty('user_id');
    expect(await setup(() => json([])).repo.updateBusinessCost(ID, costDraft)).toEqual({ ok: false, error: { kind: 'not-found' } });
  });

  it('deletes one Business Cost by id', async () => {
    const { repo, calls } = setup(() => json([{ id: ID }]));
    expect(await repo.deleteBusinessCost(ID)).toEqual({ ok: true, value: { id: ID } });
    expect(calls[0].url).toBe(`${URL_BASE}/business_costs?id=eq.${ID}&select=id`);
    expect(calls[0].init.method).toBe('DELETE');
    expect(await setup(() => json([])).repo.deleteBusinessCost(ID)).toEqual({ ok: false, error: { kind: 'not-found' } });
    expect(await setup(() => json([{ id: 'other' }])).repo.deleteBusinessCost(ID)).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it('maps signed-out and network failures like the other records', async () => {
    const { repo, calls } = setup(() => json([]), null);
    expect(await repo.saveBusinessCost(costDraft)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(calls).toHaveLength(0);
    const offline = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await offline.repo.listBusinessCosts()).toEqual({ ok: false, error: { kind: 'unreachable' } });
  });
});

describe('a Job from a Quote', () => {
  it('sends the Quote it came from, and reads it back', async () => {
    const { repo, calls } = setup(() => json([jobRow({ quote_id: 'q-7' })], 201));
    const result = await repo.saveJob({ ...jobDraft, quoteId: 'q-7' });
    expect(JSON.parse(calls[0].init.body as string).quote_id).toBe('q-7');
    expect(result.ok && result.value.quoteId).toBe('q-7');
  });

  it('skips a Job whose link is not a Quote id', async () => {
    const { repo } = setup(() => json([jobRow({ quote_id: 42 }), jobRow({ id: 'j2', quote_id: null })]));
    const result = await repo.listJobs();
    expect(result.ok && result.value.map((j) => [j.id, j.quoteId])).toEqual([['j2', null]]);
  });
});

describe('listUpcomingQuotes', () => {
  function routed(byPath: Record<string, () => Response>) {
    const calls: string[] = [];
    const repo = createRepository({
      url: URL_BASE,
      getToken: async () => 'jwt-1',
      fetch: (async (url: string) => {
        calls.push(url);
        const path = url.slice(URL_BASE.length).split('?')[0];
        return byPath[path]();
      }) as unknown as typeof fetch,
    });
    return { repo, calls };
  }

  it('leaves out every Quote that has become a Job', async () => {
    const { repo, calls } = routed({
      '/quotes': () => json([row({ id: 'q1' }), row({ id: 'q2', name: 'Mall weekend' }), row({ id: 'q3', name: 'Reyes debut' })]),
      '/jobs': () => json([{ quote_id: 'q2' }, { quote_id: null }, { nope: 1 }]),
    });
    const result = await repo.listUpcomingQuotes();
    expect(result.ok && result.value.map((q) => q.id)).toEqual(['q1', 'q3']);
    expect(calls).toContain(`${URL_BASE}/jobs?select=quote_id&quote_id=not.is.null`);
  });

  it('fails as a whole when either read fails, so a logged Quote never reappears', async () => {
    const offline = () => {
      throw new TypeError('Failed to fetch');
    };
    const { repo } = routed({ '/quotes': () => json([row()]), '/jobs': offline });
    expect(await repo.listUpcomingQuotes()).toEqual({ ok: false, error: { kind: 'unreachable' } });
    const second = routed({ '/quotes': () => json({}, 500), '/jobs': () => json([]) });
    expect(await second.repo.listUpcomingQuotes()).toEqual({ ok: false, error: { kind: 'rejected', status: 500 } });
  });
});

describe('updateJob and deleteJob', () => {
  const ID = '0b0e0f7e-0000-4000-8000-0000000000j1';

  it('patches that one Job by id with its content columns, and never the Quote link or a user id', async () => {
    const { repo, calls } = setup(() => json([jobRow({ id: ID, name: 'Reyes debut', quote_id: 'q-7' })]));
    const result = await repo.updateJob(ID, { ...jobDraft, jobDate: toIsoDate('2026-11-30')! });
    expect(result.ok && [result.value.id, result.value.quoteId]).toEqual([ID, 'q-7']);
    expect(calls[0].url).toBe(`${URL_BASE}/jobs?id=eq.${ID}`);
    expect(calls[0].init.method).toBe('PATCH');
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ name: 'Reyes debut', job_date: '2026-11-30', mode: inputs.mode, net_profit: figures.netProfit });
    expect(Object.keys(body).sort()).toEqual(
      ['break_even_copies', 'breakdown', 'gross_revenue', 'inputs', 'job_date', 'mode', 'name', 'net_profit', 'profit_margin', 'total_expenses'],
    );
  });

  it('never sends a Quote link even if one is passed in', async () => {
    const { repo, calls } = setup(() => json([jobRow({ id: ID })]));
    await repo.updateJob(ID, { ...jobDraft, quoteId: 'q-other' } as JobDraft);
    expect(JSON.parse(calls[0].init.body as string)).not.toHaveProperty('quote_id');
  });

  it('is not-found, and never a new Job, when no row comes back', async () => {
    expect(await setup(() => json([])).repo.updateJob(ID, jobDraft)).toEqual({ ok: false, error: { kind: 'not-found' } });
  });

  it('deletes that one Job by id and asks only for its id back', async () => {
    const { repo, calls } = setup(() => json([{ id: ID }]));
    expect(await repo.deleteJob(ID)).toEqual({ ok: true, value: { id: ID } });
    expect(calls[0].url).toBe(`${URL_BASE}/jobs?id=eq.${ID}&select=id`);
    expect(calls[0].init.method).toBe('DELETE');
    expect(await setup(() => json([])).repo.deleteJob(ID)).toEqual({ ok: false, error: { kind: 'not-found' } });
  });

  it('sends nothing when signed out', async () => {
    const { repo, calls } = setup(() => json([]), null);
    expect(await repo.deleteJob(ID)).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(calls).toHaveLength(0);
  });
});
