/**
 * Job editing's memory (issue #19). Opening a Job from the Ledger loads its
 * numbers into the Calculator, so the calculation that was on screen is kept
 * here and put back when editing ends, by Cancel or by saved changes, as
 * Quote editing does (src/lib/quote-edit.ts). Nothing typed is lost
 * (ADR-0003).
 *
 * It lives in sessionStorage with the Job being edited, so a reload (or the
 * return from signing in again) resumes editing that same Job, and it ends
 * with the tab. Every touch is guarded and what is read back is validated.
 */

import type { CalculationInputs } from './calculate';
import { getSessionStorage } from './job-entry';
import { sanitizeState, type StorageLike } from './persistence';
import { toIsoDate, type IsoDate } from './repository';

export const JOB_EDIT_KEY = 'litrato-calculator:job-edit:v1';

/** Which Job is open in the Calculator: enough to save over it and to name it. */
export interface JobRef {
  id: string;
  name: string;
  jobDate: IsoDate;
}

export interface StoredJobEdit {
  job: JobRef;
  /** The calculation that was on screen before the Job was opened. */
  before: CalculationInputs;
}

export function parseJobRef(value: unknown): JobRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, jobDate } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || name === '') return null;
  const date = typeof jobDate === 'string' ? toIsoDate(jobDate) : null;
  return date ? { id, name, jobDate: date } : null;
}

/** The Job being edited in this tab and what to put back, or null when none is. */
export function loadJobEdit(storage: StorageLike | null = getSessionStorage()): StoredJobEdit | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(JOB_EDIT_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { job, before } = value as Record<string, unknown>;
    const ref = parseJobRef(job);
    if (!ref || typeof before !== 'object' || before === null || Array.isArray(before)) return null;
    return { job: ref, before: sanitizeState(before) };
  } catch {
    return null;
  }
}

export function saveJobEdit(edit: StoredJobEdit, storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.setItem(JOB_EDIT_KEY, JSON.stringify(edit));
  } catch {
    // Without storage, editing still puts the numbers back within this page load.
  }
}

export function clearJobEdit(storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.removeItem(JOB_EDIT_KEY);
  } catch {
    // Nothing to do: a copy that can't be removed can't be read either.
  }
}
