/**
 * Job entry's memory (issue #28). Logging a Job edits the Calculator's own
 * numbers, so the calculation from before Job entry is kept here and put back
 * when Job entry ends, by Cancel or by a saved Job. Nothing typed is lost
 * (ADR-0003).
 *
 * It lives in sessionStorage, so it survives the page reload that signing in
 * with Google causes and ends with the tab. A stored copy also means "this tab
 * is in Job entry", which is how Job entry comes back after that reload.
 * Every touch is guarded and what is read back is validated, as in
 * persistence.ts.
 */

import type { CalculationInputs } from './calculate';
import { sanitizeState, type StorageLike } from './persistence';

export const JOB_ENTRY_KEY = 'litrato-calculator:job-entry-before:v1';

/** The tab's sessionStorage, or null when it cannot be reached. */
export function getSessionStorage(): StorageLike | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** The calculation from before Job entry, or null when this tab isn't in Job entry. */
export function loadJobEntryBefore(storage: StorageLike | null = getSessionStorage()): CalculationInputs | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(JOB_ENTRY_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    return sanitizeState(value);
  } catch {
    return null;
  }
}

export function saveJobEntryBefore(inputs: CalculationInputs, storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.setItem(JOB_ENTRY_KEY, JSON.stringify(inputs));
  } catch {
    // Without storage, Job entry still restores within this page load.
  }
}

export function clearJobEntryBefore(storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.removeItem(JOB_ENTRY_KEY);
  } catch {
    // Nothing to do: a copy that can't be removed can't be read either.
  }
}
