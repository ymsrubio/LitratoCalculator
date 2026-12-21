/**
 * The rules shared by every sheet that saves the Calculator's numbers as a
 * record (a Quote, issue #17, or a Job, issue #28), kept React-free so they
 * are tested without rendering. Each kind brings its own words as a SaveCopy:
 * src/lib/quotes.ts and src/lib/jobs.ts.
 */

import { toIsoDate, type IsoDate, type RepositoryError } from './repository';

export const RECORD_NAME_MAX = 120;

/** Every word a save sheet shows, so the sheet itself holds none. */
export interface SaveCopy {
  /** `Quote` or `Job`, as used in sentences. */
  noun: string;
  /** The button that opens the sheet. */
  trigger: string;
  title: string;
  /** Before the profit in the sheet's summary line, e.g. `Expected profit`. */
  profitLabel: string;
  nameLabel: string;
  namePlaceholder: string;
  dateLabel: string;
  problems: Record<'name' | 'date', string>;
  submit: string;
  signInTitle: string;
  signInText: string;
  /** The toast after a good save. */
  saved: (name: string) => string;
}

export type SaveFormResult =
  | { ok: true; name: string; date: IsoDate }
  | { ok: false; problem: 'name' | 'date' };

/** Checks a save sheet's name and date, in the order they appear. */
export function readSaveForm(name: string, date: string): SaveFormResult {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.length > RECORD_NAME_MAX) return { ok: false, problem: 'name' };
  const iso = toIsoDate(date);
  if (!iso) return { ok: false, problem: 'date' };
  return { ok: true, name: trimmed, date: iso };
}

/** What to tell the user when a save fails. Every message says nothing was saved. */
export function saveErrorText(error: RepositoryError, noun: string): string {
  switch (error.kind) {
    case 'signed-out':
      return `Your sign-in has run out, so the ${noun} was not saved. Sign in again on the Account tab, then save.`;
    case 'unreachable':
      return `Couldn't reach the server, so the ${noun} was not saved. Check your connection and try again.`;
    case 'rejected':
      // A Job naming a Quote that already became a Job (another phone got
      // there first) breaks the database's one-Job-per-Quote rule.
      if (error.status === 409) {
        return `That Quote has already been logged as a Job, so this ${noun} was not saved.`;
      }
      return `Something went wrong and the ${noun} was not saved. Please try again.`;
    case 'not-found':
      // A Quote logged as a Job is frozen (#29), and RLS makes it look missing.
      return noun === 'Quote'
        ? "This Quote can't be changed any more, so the changes were not saved. It may have been deleted or logged as a Job on another phone."
        : `This ${noun} isn't there any more, so the changes were not saved. It may have been deleted on another phone.`;
    default:
      return `Something went wrong and the ${noun} was not saved. Please try again.`;
  }
}
