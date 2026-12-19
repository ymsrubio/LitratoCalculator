/**
 * The only module in the app that performs data access (issue #17, #10 §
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

export type RepositoryError =
  | { kind: 'signed-out' }
  | { kind: 'unreachable' }
  | { kind: 'rejected'; status: number }
  | { kind: 'invalid-response' };

export type Result<T> = { ok: true; value: T } | { ok: false; error: RepositoryError };

export interface Repository {
  saveQuote(draft: QuoteDraft): Promise<Result<Quote>>;
  /** Every Quote of the signed-in Account, latest event date first. */
  listQuotes(): Promise<Result<Quote[]>>;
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

function parseBreakdown(value: unknown): CalculationBreakdown | null {
  if (!isRecord(value)) return null;
  const parsed: Partial<Record<keyof CalculationBreakdown, number>> = {};
  for (const field of BREAKDOWN_FIELDS) {
    const n = toNumber(value[field]);
    if (n === null) return null;
    parsed[field] = n;
  }
  return parsed as CalculationBreakdown;
}

function parseQuote(row: unknown): Quote | null {
  if (!isRecord(row)) return null;
  const { id, name, event_date, mode, created_at } = row;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof name !== 'string' || name === '') return null;
  if (typeof event_date !== 'string') return null;
  const eventDate = toIsoDate(event_date);
  if (!eventDate) return null;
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
    eventDate,
    createdAt: created_at,
    inputs: sanitizeState(row.inputs),
    figures: { grossRevenue, totalExpenses, netProfit, profitMargin, breakEvenCopies, breakdown },
  };
}

function parseRows(body: unknown): Quote[] | null {
  if (!Array.isArray(body)) return null;
  const quotes: Quote[] = [];
  for (const row of body) {
    const quote = parseQuote(row);
    if (!quote) return null;
    quotes.push(quote);
  }
  return quotes;
}

function toRow(draft: QuoteDraft) {
  const { inputs, figures } = draft;
  return {
    name: draft.name.trim(),
    event_date: draft.eventDate,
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

export function createRepository(deps: RepositoryDeps): Repository {
  /**
   * The one place a request is made. `parse` turns the JSON body into the
   * caller's value, or null when it is not what was promised.
   */
  async function request<T>(
    method: 'GET' | 'POST',
    pathAndQuery: string,
    body: unknown,
    parse: (json: unknown) => T | null,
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
      if (method === 'POST') headers.Prefer = 'return=representation';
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
    return value === null
      ? { ok: false, error: { kind: 'invalid-response' } }
      : { ok: true, value };
  }

  return {
    saveQuote: (draft) =>
      request('POST', '/quotes', toRow(draft), (json) => {
        const rows = parseRows(json);
        return rows?.length === 1 ? rows[0] : null;
      }),
    listQuotes: () =>
      request('GET', '/quotes?select=*&order=event_date.desc,created_at.desc', undefined, parseRows),
  };
}
