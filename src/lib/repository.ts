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

import type { CalculationInputs, CalculationResult } from './calculate';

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
  /** The Data API REST URL, ending in `/rest/v1`. */
  url: string;
  /** The current JWT, or null when nobody is signed in. Read on every request. */
  getToken: () => Promise<string | null>;
  fetch: typeof fetch;
}

export function readDataApiConfig(raw: string | undefined): DataApiConfig {
  void raw;
  throw new Error('not implemented');
}

export function toIsoDate(value: string): IsoDate | null {
  void value;
  throw new Error('not implemented');
}

export function createRepository(deps: RepositoryDeps): Repository {
  void deps;
  throw new Error('not implemented');
}
