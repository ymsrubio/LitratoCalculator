/**
 * The UI rules for Quotes (CONTEXT.md § Quote, issue #17), kept React-free so
 * they are tested without rendering. Data access is src/lib/repository.ts.
 */

import type { AuthState } from './auth';
import type { Mode } from './calculate';
import { toIsoDate, type IsoDate, type RepositoryError } from './repository';

/**
 * What saving and listing Quotes can do right now.
 * - `unavailable`: sign-in or the Data API isn't set up, so no Quote UI shows
 *   at all and the app looks exactly as it does without accounts.
 * - `checking`: sign-in is set up and still being asked about.
 * - `signed-out`: Save offers sign-in instead of saving.
 * - `signed-in`: Save saves, and the Ledger lists Upcoming Quotes.
 */
export type QuoteAccess = 'unavailable' | 'checking' | 'signed-out' | 'signed-in';

export function quoteAccess(auth: AuthState, hasRepository: boolean): QuoteAccess {
  if (!hasRepository || auth.status === 'unconfigured') return 'unavailable';
  return auth.status;
}

export const QUOTE_NAME_MAX = 120;

export const MODE_LABELS: Record<Mode, string> = {
  package: 'Package Rental',
  retail: 'Retail Booth',
  percent: 'Percentage Cut',
};

export type QuoteFormResult =
  | { ok: true; name: string; eventDate: IsoDate }
  | { ok: false; problem: 'name' | 'date' };

/** Checks the Save form, in the order its fields appear. */
export function readQuoteForm(name: string, eventDate: string): QuoteFormResult {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.length > QUOTE_NAME_MAX) return { ok: false, problem: 'name' };
  const date = toIsoDate(eventDate);
  if (!date) return { ok: false, problem: 'date' };
  return { ok: true, name: trimmed, eventDate: date };
}

export const FORM_PROBLEM_TEXT: Record<'name' | 'date', string> = {
  name: 'Give the Quote a name, like the client or the event.',
  date: 'Pick the date of the event.',
};

/** What to tell the user when a save fails. Every message says nothing was saved. */
export function saveErrorText(error: RepositoryError): string {
  switch (error.kind) {
    case 'signed-out':
      return 'Your sign-in has run out, so the Quote was not saved. Sign in again on the Account tab, then save.';
    case 'unreachable':
      return "Couldn't reach the server, so the Quote was not saved. Check your connection and try again.";
    default:
      return 'Something went wrong and the Quote was not saved. Please try again.';
  }
}

/** What to tell the user when the Upcoming list can't load. */
export function listErrorText(error: RepositoryError): string {
  switch (error.kind) {
    case 'signed-out':
      return 'Your sign-in has run out. Sign in again on the Account tab to see your Quotes.';
    case 'unreachable':
      return "Couldn't reach the server to load your Quotes. Check your connection and try again.";
    default:
      return "Your Quotes couldn't be loaded. Please try again.";
  }
}

/** `2027-03-14` → `Sun, Mar 14, 2027`, the same calendar day in every time zone. */
export function formatEventDate(date: IsoDate): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
