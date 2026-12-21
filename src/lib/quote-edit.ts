/**
 * Quote editing's memory (issue #27). Opening a Quote from Upcoming loads its
 * numbers into the Calculator, so the calculation that was on screen is kept
 * here and put back when editing ends, by Cancel or by saved changes, exactly
 * as Job entry does (src/lib/job-entry.ts). Nothing typed is lost (ADR-0003).
 *
 * It lives in sessionStorage with the Quote being edited, so a reload (or the
 * return from signing in again) resumes editing that same Quote, and it ends
 * with the tab. Every touch is guarded and what is read back is validated.
 */

import type { CalculationInputs } from './calculate';
import { getSessionStorage } from './job-entry';
import { sanitizeState, type StorageLike } from './persistence';
import { toIsoDate, type IsoDate } from './repository';

export const QUOTE_EDIT_KEY = 'litrato-calculator:quote-edit:v1';

/** Which Quote is open in the Calculator: enough to save over it and to name it. */
export interface QuoteRef {
  id: string;
  name: string;
  eventDate: IsoDate;
}

export interface StoredQuoteEdit {
  quote: QuoteRef;
  /** The calculation that was on screen before the Quote was opened. */
  before: CalculationInputs;
}

export function parseQuoteRef(value: unknown): QuoteRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, eventDate } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || name === '') return null;
  const date = typeof eventDate === 'string' ? toIsoDate(eventDate) : null;
  return date ? { id, name, eventDate: date } : null;
}

/** The Quote being edited in this tab and what to put back, or null when none is. */
export function loadQuoteEdit(storage: StorageLike | null = getSessionStorage()): StoredQuoteEdit | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(QUOTE_EDIT_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { quote, before } = value as Record<string, unknown>;
    const ref = parseQuoteRef(quote);
    if (!ref || typeof before !== 'object' || before === null || Array.isArray(before)) return null;
    return { quote: ref, before: sanitizeState(before) };
  } catch {
    return null;
  }
}

export function saveQuoteEdit(edit: StoredQuoteEdit, storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.setItem(QUOTE_EDIT_KEY, JSON.stringify(edit));
  } catch {
    // Without storage, editing still puts the numbers back within this page load.
  }
}

export function clearQuoteEdit(storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.removeItem(QUOTE_EDIT_KEY);
  } catch {
    // Nothing to do: a copy that can't be removed can't be read either.
  }
}
