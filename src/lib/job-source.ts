/**
 * Which Quote a Job is being logged from (issue #29), kept beside Job entry's
 * copy of the earlier calculation (src/lib/job-entry.ts) in sessionStorage,
 * so a reload mid Job entry still saves the Job linked to its Quote. Cleared
 * whenever Job entry ends. Every touch is guarded and what is read back is
 * validated.
 */

import { getSessionStorage } from './job-entry';
import type { StorageLike } from './persistence';
import { parseQuoteRef, type QuoteRef } from './quote-edit';

export const JOB_SOURCE_KEY = 'litrato-calculator:job-entry-quote:v1';

/** The Quote this tab's Job entry started from, or null for a Job on its own. */
export function loadJobSource(storage: StorageLike | null = getSessionStorage()): QuoteRef | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(JOB_SOURCE_KEY);
    return raw === null ? null : parseQuoteRef(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveJobSource(quote: QuoteRef, storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.setItem(JOB_SOURCE_KEY, JSON.stringify(quote));
  } catch {
    // Without storage, the link still holds within this page load.
  }
}

export function clearJobSource(storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.removeItem(JOB_SOURCE_KEY);
  } catch {
    // Nothing to do: a copy that can't be removed can't be read either.
  }
}
