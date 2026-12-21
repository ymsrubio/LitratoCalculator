/**
 * The UI rules for Quotes (CONTEXT.md § Quote, issue #17), kept React-free so
 * they are tested without rendering. Data access is src/lib/repository.ts.
 */

import type { AuthState } from './auth';
import type { Mode } from './calculate';
import type { IsoDate, RepositoryError } from './repository';
import type { SaveCopy } from './save-form';

/**
 * What saving and listing Quotes and Jobs can do right now.
 * - `unavailable`: sign-in or the Data API isn't set up, so no Quote or Job UI shows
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

export const MODE_LABELS: Record<Mode, string> = {
  package: 'Package Rental',
  retail: 'Retail Booth',
  percent: 'Percentage Cut',
};

export const QUOTE_SAVE_COPY: SaveCopy = {
  noun: 'Quote',
  trigger: 'Save as Quote',
  title: 'Save as Quote',
  profitLabel: 'Expected profit',
  nameLabel: 'Quote name',
  namePlaceholder: 'e.g. Cruz wedding',
  dateLabel: 'Event date',
  problems: {
    name: 'Give the Quote a name, like the client or the event.',
    date: 'Pick the date of the event.',
  },
  submit: 'Save Quote',
  signInTitle: 'Sign in to save Quotes',
  signInText:
    "A Quote keeps this calculation for an upcoming event, in your Account, so it's there on any phone you sign in on. Your numbers stay on this phone while you sign in, and you come straight back here to name and save it.",
  saved: (name) => `Saved Quote: ${name}`,
};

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

/** The save sheet while a Quote opened from Upcoming is in the Calculator (issue #27). */
export const QUOTE_EDIT_COPY: SaveCopy = {
  ...QUOTE_SAVE_COPY,
  trigger: 'Save changes',
  title: 'Save changes to this Quote',
  submit: 'Save changes',
  signInTitle: 'Sign in to save your changes',
  signInText:
    'Your changes stay on this phone while you sign in, and you come straight back here to save them.',
  saved: (name) => `Updated Quote: ${name}`,
};

/** The words above the Calculator while it holds a Quote opened from Upcoming. */
export function quoteEditBanner(name: string, eventDate: IsoDate) {
  return {
    title: 'Changing a Quote',
    text: `“${name}”, for ${formatEventDate(eventDate)}. Change the numbers, then tap Save changes. Cancel puts back the numbers you had before.`,
    cancel: 'Cancel',
  };
}

/** The question before a Quote is deleted. Plain words, and it says it can't be undone. */
export function deleteQuestion(name: string) {
  return {
    title: 'Delete this Quote?',
    text: `“${name}” will be removed from Upcoming on every phone. This can't be undone.`,
    keep: 'Keep it',
    confirm: 'Delete Quote',
  };
}

/** What to tell the user when a delete fails. Every message says nothing was deleted. */
export function deleteErrorText(error: RepositoryError): string {
  switch (error.kind) {
    case 'signed-out':
      return 'Your sign-in has run out, so the Quote was not deleted. Sign in again on the Account tab, then try again.';
    case 'unreachable':
      return "Couldn't reach the server, so the Quote was not deleted. Check your connection and try again.";
    case 'not-found':
      // RLS makes a Quote frozen by its Job (#29) look the same as a missing one.
      return 'This Quote was already deleted or logged as a Job on another phone.';
    default:
      return 'Something went wrong and the Quote was not deleted. Please try again.';
  }
}

/** Something already in the Calculator that opening a Quote would replace. */
export type CalculatorTask =
  | { kind: 'job' }
  | { kind: 'quote'; name: string }
  | { kind: 'job-edit'; name: string };

/** Why a Quote or Job can't be opened yet, and what to do instead. */
export function busyText(task: CalculatorTask): string {
  switch (task.kind) {
    case 'job':
      return "You're logging a Job in the Calculator. Save it or cancel it there first, then come back.";
    case 'quote':
      return `You're changing the Quote “${task.name}” in the Calculator. Save or cancel those changes there first.`;
    case 'job-edit':
      return `You're changing the Job “${task.name}” in the Calculator. Save or cancel those changes there first.`;
  }
}
