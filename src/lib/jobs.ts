/**
 * The UI rules for logging a Job (CONTEXT.md § Job, issue #28), kept
 * React-free so they are tested without rendering. A Job is logged from the
 * Calculator in Job-entry state, opened by "Log a Job" on the Ledger; data
 * access is src/lib/repository.ts.
 */

import { formatEventDate } from './quotes';
import { toIsoDate, type IsoDate, type RepositoryError } from './repository';
import type { SaveCopy } from './save-form';

export const JOB_SAVE_COPY: SaveCopy = {
  noun: 'Job',
  trigger: 'Save Job',
  title: 'Log this Job',
  profitLabel: 'Profit',
  nameLabel: 'Job name',
  namePlaceholder: 'e.g. Reyes debut',
  dateLabel: 'Date of the Job',
  problems: {
    name: 'Give the Job a name, like the client or the event.',
    date: 'Pick the date the Job happened.',
  },
  submit: 'Save Job',
  signInTitle: 'Sign in to log Jobs',
  signInText:
    "A Job is kept in your Account's Ledger, so it's there on any phone you sign in on. Your numbers stay on this phone while you sign in, and you come straight back here to name and save it.",
  saved: (name) => `Logged Job: ${name}`,
};

/** The words above the Calculator while it is logging a Job. */
export const JOB_ENTRY_BANNER = {
  title: 'Logging a Job',
  text: 'Enter what really happened at the event, then tap Save Job. This is not saved as a Quote.',
  cancel: 'Cancel',
};

/** The banner while logging a Job from a Quote (issue #29). */
export function jobFromQuoteBanner(name: string, eventDate: IsoDate) {
  return {
    title: 'Logging a Job from a Quote',
    text: `From the Quote “${name}”, for ${formatEventDate(eventDate)}. Change anything that turned out differently, then tap Save Job. The Quote itself stays as it was.`,
    cancel: 'Cancel',
  };
}

/**
 * Today on the phone's own calendar, as the Job date's starting value: a Job
 * is usually logged the day it happens or soon after.
 */
export function localToday(now: Date = new Date()): IsoDate {
  const pad = (n: number) => String(n).padStart(2, '0');
  const value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return toIsoDate(value) as IsoDate;
}

/** The save sheet while correcting a Job opened from the Ledger (issue #19). */
export const JOB_EDIT_COPY: SaveCopy = {
  ...JOB_SAVE_COPY,
  trigger: 'Save changes',
  title: 'Save changes to this Job',
  submit: 'Save changes',
  signInTitle: 'Sign in to save your changes',
  signInText:
    'Your changes stay on this phone while you sign in, and you come straight back here to save them.',
  saved: (name) => `Updated Job: ${name}`,
};

/** The words above the Calculator while it holds a Job opened from the Ledger. */
export function jobEditBanner(name: string, jobDate: IsoDate) {
  return {
    title: 'Changing a Job',
    text: `“${name}”, from ${formatEventDate(jobDate)}. Fix what was entered wrong, then tap Save changes. Cancel puts back the numbers you had before.`,
    cancel: 'Cancel',
  };
}

/**
 * The question before a Job is deleted. Plain words, it says it can't be
 * undone, and a Job from a Quote says its Quote goes back to Upcoming.
 */
export function jobDeleteQuestion(name: string, fromQuote: boolean) {
  return {
    title: 'Delete this Job?',
    text: fromQuote
      ? `“${name}” will be removed from the Ledger on every phone, and its month's profit will change. The Quote it came from goes back to Upcoming, as it was saved, so you can log it again. This can't be undone.`
      : `“${name}” will be removed from the Ledger on every phone, and its month's profit will change. This can't be undone.`,
    keep: 'Keep it',
    confirm: 'Delete Job',
  };
}

/** What to tell the user when deleting a Job fails. Every message says nothing was deleted, except when it was already gone. */
export function jobDeleteErrorText(error: RepositoryError): string {
  switch (error.kind) {
    case 'signed-out':
      return 'Your sign-in has run out, so the Job was not deleted. Sign in again on the Account tab, then try again.';
    case 'unreachable':
      return "Couldn't reach the server, so the Job was not deleted. Check your connection and try again.";
    case 'not-found':
      return 'This Job was already deleted, perhaps on another phone.';
    default:
      return 'Something went wrong and the Job was not deleted. Please try again.';
  }
}
