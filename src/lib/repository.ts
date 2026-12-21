/**
 * The only module in the app that performs data access (issues #17, #28 and #30, #10 §
 * "New seam"). Components hold a Repository and never see HTTP, URLs or
 * tokens.
 *
 * Reads and writes go straight to Neon through the Data API, which speaks
 * PostgREST, authorised by the signed-in user's Neon Auth JWT (ADR-0001,
 * ADR-0003). Isolation between Accounts is enforced by the RLS policies in
 * db/migrations, not here: this module never sends or filters on a user id.
 */

import type { CalculationBreakdown, CalculationInputs, CalculationResult, Mode } from './calculate';
import { sanitizeState } from './persistence';

export type DataApiConfig =
  | { kind: 'ready'; url: string }
  | { kind: 'missing' }
  | { kind: 'invalid' };

/** A calendar date with no time or zone, as `YYYY-MM-DD`. */
export type IsoDate = string & { readonly __brand: 'IsoDate' };

/** What the Calculator hands over to keep a calculation as a Quote. */
export interface QuoteDraft {
  name: string;
  eventDate: IsoDate;
  /** Carries the Mode; a Quote has no separate mode field to disagree with it. */
  inputs: CalculationInputs;
  /** Stored as computed, so a later formula change never rewrites a prediction. */
  figures: CalculationResult;
}

export interface Quote extends QuoteDraft {
  id: string;
  createdAt: string;
}

/**
 * What the Calculator hands over to log a Job: what actually happened
 * (CONTEXT.md § Job). A Job may come from one of the Account's Quotes
 * (issue #29), which then no longer changes; one logged on its own has none
 * (issue #28).
 */
export interface JobDraft {
  name: string;
  /** The day the Job happened. */
  jobDate: IsoDate;
  inputs: CalculationInputs;
  /** Stored as computed, so a later formula change never rewrites history. */
  figures: CalculationResult;
  /** The Quote this Job was logged from. Set once, when the Job is saved. */
  quoteId?: string | null;
}

/** What can change when a Job is corrected: everything but its Quote link. */
export type JobChanges = Omit<JobDraft, 'quoteId'>;

export interface Job extends JobDraft {
  id: string;
  createdAt: string;
  quoteId: string | null;
}

/**
 * What the Ledger hands over to record a Business Cost: money spent running
 * the business that belongs to no single Job (CONTEXT.md § Business Cost,
 * issue #30). No Mode and no rows: one name, one amount, one date.
 */
export interface BusinessCostDraft {
  name: string;
  /** Pesos, more than zero, to the centavo. */
  amount: number;
  /** The day it was paid; it counts in that day's month. */
  paidOn: IsoDate;
}

export interface BusinessCost extends BusinessCostDraft {
  id: string;
  createdAt: string;
}

export type RepositoryError =
  | { kind: 'signed-out' }
  | { kind: 'unreachable' }
  | { kind: 'rejected'; status: number }
  | { kind: 'invalid-response' }
  /** The record is gone, or belongs to another Account: RLS makes the two look the same. */
  | { kind: 'not-found' };

export type Result<T> = { ok: true; value: T } | { ok: false; error: RepositoryError };

export interface Repository {
  saveQuote(draft: QuoteDraft): Promise<Result<Quote>>;
  /** Every Quote of the signed-in Account, latest event date first. */
  listQuotes(): Promise<Result<Quote[]>>;
  /** The Quotes that have not become a Job yet, latest event date first. */
  listUpcomingQuotes(): Promise<Result<Quote[]>>;
  /**
   * Saves new figures over an existing Quote. `not-found` when it was deleted
   * meanwhile or isn't this Account's, so an edit can never create a Quote.
   */
  updateQuote(id: string, draft: QuoteDraft): Promise<Result<Quote>>;
  /** Deletes one Quote. `not-found` when it is already gone or not this Account's. */
  deleteQuote(id: string): Promise<Result<{ id: string }>>;
  saveJob(draft: JobDraft): Promise<Result<Job>>;
  /** Every Job of the signed-in Account, latest Job date first. */
  listJobs(): Promise<Result<Job[]>>;
  /**
   * Saves corrected figures over an existing Job (issue #19). Never sends the
   * Quote link, which no request may change. `not-found` when it was deleted
   * meanwhile or isn't this Account's, so an edit can never create a Job.
   */
  updateJob(id: string, draft: JobChanges): Promise<Result<Job>>;
  /** Deletes one Job; a Quote it came from returns to Upcoming. `not-found` when already gone or not this Account's. */
  deleteJob(id: string): Promise<Result<{ id: string }>>;
  saveBusinessCost(draft: BusinessCostDraft): Promise<Result<BusinessCost>>;
  /** Every Business Cost of the signed-in Account, latest date paid first. */
  listBusinessCosts(): Promise<Result<BusinessCost[]>>;
  /** `not-found` when it was deleted meanwhile or isn't this Account's. */
  updateBusinessCost(id: string, draft: BusinessCostDraft): Promise<Result<BusinessCost>>;
  /** `not-found` when it is already gone or not this Account's. */
  deleteBusinessCost(id: string): Promise<Result<{ id: string }>>;
}

export interface RepositoryDeps {
  /** The Data API REST URL, ending in `/rest/v1` (see readDataApiConfig). */
  url: string;
  /** The current JWT, or null when nobody is signed in. Read on every request. */
  getToken: () => Promise<string | null>;
  fetch: typeof fetch;
}

export function readDataApiConfig(raw: string | undefined): DataApiConfig {
  const value = raw?.trim();
  if (!value) return { kind: 'missing' };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { kind: 'invalid' };
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
    return { kind: 'invalid' };
  }
  if (url.search || url.hash) return { kind: 'invalid' };
  // Neon shows the Data API URL as `https://<endpoint>/<database>/rest/v1`.
  // Accept it with or without that suffix, so either copy works.
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '') return { kind: 'invalid' };
  const base = `${url.origin}${path}`;
  return { kind: 'ready', url: base.endsWith('/rest/v1') ? base : `${base}/rest/v1` };
}

export function toIsoDate(value: string): IsoDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? (value as IsoDate) : null;
}

const MODES: readonly Mode[] = ['package', 'retail', 'percent'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Postgres `numeric` can arrive as a JSON number or as a string. */
function toNumber(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

const BREAKDOWN_FIELDS: readonly (keyof CalculationBreakdown)[] = [
  'photoSales',
  'printsCost',
  'staffCost',
  'organizerCut',
  'spaceRentalCost',
  'transportCost',
  'totalMiscCost',
  'totalCustomRevenue',
];

/**
 * A breakdown field that is absent or null reads as 0, so adding a field to
 * CalculationBreakdown later never hides the records saved before it. A field
 * that is present but not a number means the row is not what was stored.
 */
function parseBreakdown(value: unknown): CalculationBreakdown | null {
  if (!isRecord(value)) return null;
  const parsed: Partial<Record<keyof CalculationBreakdown, number>> = {};
  for (const field of BREAKDOWN_FIELDS) {
    const raw = value[field];
    const n = raw === undefined || raw === null ? 0 : toNumber(raw);
    if (n === null) return null;
    parsed[field] = n;
  }
  return parsed as CalculationBreakdown;
}

/** The columns a Quote and a Job share, read back from one row. */
interface StoredCalculation {
  id: string;
  name: string;
  date: IsoDate;
  createdAt: string;
  inputs: CalculationInputs;
  figures: CalculationResult;
}

/** Validates one row field by field; null when it is not a saved calculation. */
function parseStored(row: unknown, dateColumn: string): StoredCalculation | null {
  if (!isRecord(row)) return null;
  const { id, name, mode, created_at } = row;
  const rawDate = row[dateColumn];
  if (typeof id !== 'string' || id === '') return null;
  if (typeof name !== 'string' || name === '') return null;
  if (typeof rawDate !== 'string') return null;
  const date = toIsoDate(rawDate);
  if (!date) return null;
  if (!MODES.includes(mode as Mode)) return null;
  if (typeof created_at !== 'string' || Number.isNaN(Date.parse(created_at))) return null;
  if (!isRecord(row.inputs) || row.inputs.mode !== mode) return null;

  const grossRevenue = toNumber(row.gross_revenue);
  const totalExpenses = toNumber(row.total_expenses);
  const netProfit = toNumber(row.net_profit);
  const profitMargin = toNumber(row.profit_margin);
  const breakdown = parseBreakdown(row.breakdown);
  if (
    grossRevenue === null ||
    totalExpenses === null ||
    netProfit === null ||
    profitMargin === null ||
    breakdown === null
  ) {
    return null;
  }
  let breakEvenCopies: number | null = null;
  if (row.break_even_copies !== null && row.break_even_copies !== undefined) {
    breakEvenCopies = toNumber(row.break_even_copies);
    if (breakEvenCopies === null) return null;
  }

  return {
    id,
    name,
    date,
    createdAt: created_at,
    inputs: sanitizeState(row.inputs),
    figures: { grossRevenue, totalExpenses, netProfit, profitMargin, breakEvenCopies, breakdown },
  };
}

function parseQuote(row: unknown): Quote | null {
  const stored = parseStored(row, 'event_date');
  if (!stored) return null;
  const { date, ...rest } = stored;
  return { ...rest, eventDate: date };
}

function parseJob(row: unknown): Job | null {
  const stored = parseStored(row, 'job_date');
  if (!stored || !isRecord(row)) return null;
  const quoteId = row.quote_id ?? null;
  if (quoteId !== null && (typeof quoteId !== 'string' || quoteId === '')) return null;
  const { date, ...rest } = stored;
  return { ...rest, jobDate: date, quoteId };
}

/** The Quote ids that Jobs were logged from; rows that aren't one are skipped. */
function parseQuoteLinks(body: unknown): string[] | null {
  if (!Array.isArray(body)) return null;
  return body.flatMap((row) => (isRecord(row) && typeof row.quote_id === 'string' && row.quote_id !== '' ? [row.quote_id] : []));
}

/** Validates one Business Cost row; null when it is not one. */
function parseBusinessCost(row: unknown): BusinessCost | null {
  if (!isRecord(row)) return null;
  const { id, name, created_at } = row;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof name !== 'string' || name === '') return null;
  if (typeof created_at !== 'string' || Number.isNaN(Date.parse(created_at))) return null;
  const paidOn = typeof row.paid_on === 'string' ? toIsoDate(row.paid_on) : null;
  const amount = toNumber(row.amount);
  if (!paidOn || amount === null || amount <= 0) return null;
  return { id, name, amount, paidOn, createdAt: created_at };
}

/**
 * A list keeps every row that parses and skips any that doesn't, so one
 * unreadable record never hides the rest. Only a body that is not a list at
 * all is an invalid response.
 */
function parseList<T>(parse: (row: unknown) => T | null) {
  return (body: unknown): T[] | null => {
    if (!Array.isArray(body)) return null;
    return body.map(parse).filter((item): item is T => item !== null);
  };
}

/**
 * An update or delete filtered by id comes back as the rows it touched: one,
 * or none when RLS hides the row or it is already gone.
 */
function parseTouched<T>(parse: (row: unknown) => T | null) {
  return (body: unknown): T | NotFound | null => {
    if (!Array.isArray(body)) return null;
    if (body.length === 0) return NOT_FOUND;
    return body.length === 1 ? parse(body[0]) : null;
  };
}

const NOT_FOUND = Symbol('not-found');
type NotFound = typeof NOT_FOUND;

/** PostgREST filter for one row by id. */
const byId = (id: string) => `id=eq.${encodeURIComponent(id)}`;

/** A save must come back as exactly the one row written, fully readable. */
function parseSaved<T>(parse: (row: unknown) => T | null) {
  return (body: unknown): T | null => (Array.isArray(body) && body.length === 1 ? parse(body[0]) : null);
}

function calculationColumns(name: string, inputs: CalculationInputs, figures: CalculationResult) {
  return {
    name: name.trim(),
    mode: inputs.mode,
    inputs,
    gross_revenue: figures.grossRevenue,
    total_expenses: figures.totalExpenses,
    net_profit: figures.netProfit,
    profit_margin: figures.profitMargin,
    break_even_copies: figures.breakEvenCopies,
    breakdown: figures.breakdown,
  };
}

const quoteRow = (draft: QuoteDraft) => ({
  ...calculationColumns(draft.name, draft.inputs, draft.figures),
  event_date: draft.eventDate,
});

/** The columns a Job's correction may change: 0003 grants update on exactly these. */
const jobColumns = (draft: JobChanges) => ({
  ...calculationColumns(draft.name, draft.inputs, draft.figures),
  job_date: draft.jobDate,
});

const jobRow = (draft: JobDraft) => ({
  ...jobColumns(draft),
  // Only a Job from a Quote names one, so a Job on its own sends no link.
  ...(draft.quoteId ? { quote_id: draft.quoteId } : {}),
});

const businessCostRow = (draft: BusinessCostDraft) => ({
  name: draft.name.trim(),
  // Postgres keeps two decimals; rounding here keeps 0.1 + 0.2 from being sent.
  amount: Math.round(draft.amount * 100) / 100,
  paid_on: draft.paidOn,
});

/** A delete by id asks only for the id back, and it must be that id. */
const deletedId = (id: string) =>
  parseTouched((row) => (isRecord(row) && row.id === id ? { id } : null));

export function createRepository(deps: RepositoryDeps): Repository {
  /**
   * The one place a request is made. `parse` turns the JSON body into the
   * caller's value, or null when it is not what was promised.
   */
  async function request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    pathAndQuery: string,
    body: unknown,
    parse: (json: unknown) => T | NotFound | null,
  ): Promise<Result<T>> {
    let response: Response;
    try {
      const token = await deps.getToken();
      if (token === null) return { ok: false, error: { kind: 'signed-out' } };
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (method !== 'GET') headers.Prefer = 'return=representation';
      response = await deps.fetch(`${deps.url}${pathAndQuery}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return { ok: false, error: { kind: 'unreachable' } };
    }
    if (response.status === 401) return { ok: false, error: { kind: 'signed-out' } };
    if (!response.ok) return { ok: false, error: { kind: 'rejected', status: response.status } };
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return { ok: false, error: { kind: 'invalid-response' } };
    }
    const value = parse(json);
    if (value === NOT_FOUND) return { ok: false, error: { kind: 'not-found' } };
    return value === null
      ? { ok: false, error: { kind: 'invalid-response' } }
      : { ok: true, value };
  }

  const listQuotes = () =>
    request('GET', '/quotes?select=*&order=event_date.desc,created_at.desc', undefined, parseList(parseQuote));

  return {
    saveQuote: (draft) => request('POST', '/quotes', quoteRow(draft), parseSaved(parseQuote)),
    listQuotes,
    // Two plain reads, joined here, rather than an embedded PostgREST query,
    // so nothing depends on how the Data API resolves the jobs → quotes link.
    listUpcomingQuotes: async () => {
      const [quotes, links] = await Promise.all([
        listQuotes(),
        request('GET', '/jobs?select=quote_id&quote_id=not.is.null', undefined, parseQuoteLinks),
      ]);
      if (!quotes.ok) return quotes;
      if (!links.ok) return links;
      const logged = new Set(links.value);
      return { ok: true, value: quotes.value.filter((quote) => !logged.has(quote.id)) };
    },
    updateQuote: (id, draft) => request('PATCH', `/quotes?${byId(id)}`, quoteRow(draft), parseTouched(parseQuote)),
    deleteQuote: (id) => request('DELETE', `/quotes?${byId(id)}&select=id`, undefined, deletedId(id)),
    saveJob: (draft) => request('POST', '/jobs', jobRow(draft), parseSaved(parseJob)),
    updateJob: (id, draft) => request('PATCH', `/jobs?${byId(id)}`, jobColumns(draft), parseTouched(parseJob)),
    deleteJob: (id) => request('DELETE', `/jobs?${byId(id)}&select=id`, undefined, deletedId(id)),
    listJobs: () =>
      request('GET', '/jobs?select=*&order=job_date.desc,created_at.desc', undefined, parseList(parseJob)),
    saveBusinessCost: (draft) =>
      request('POST', '/business_costs', businessCostRow(draft), parseSaved(parseBusinessCost)),
    listBusinessCosts: () =>
      request(
        'GET',
        '/business_costs?select=*&order=paid_on.desc,created_at.desc',
        undefined,
        parseList(parseBusinessCost),
      ),
    updateBusinessCost: (id, draft) =>
      request('PATCH', `/business_costs?${byId(id)}`, businessCostRow(draft), parseTouched(parseBusinessCost)),
    deleteBusinessCost: (id) =>
      request('DELETE', `/business_costs?${byId(id)}&select=id`, undefined, deletedId(id)),
  };
}
