/**
 * The UI rules for logging a Job (CONTEXT.md § Job, issue #28), kept
 * React-free so they are tested without rendering. A Job is logged from the
 * Calculator in Job-entry state, opened by "Log a Job" on the Ledger; data
 * access is src/lib/repository.ts.
 */

import { formatEventDate } from './quotes';
import { toIsoDate, type IsoDate } from './repository';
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
