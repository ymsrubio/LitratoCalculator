import { describe, expect, it } from 'vitest';
import type { AuthState } from './auth';
import {
  busyText,
  deleteErrorText,
  deleteQuestion,
  formatEventDate,
  listErrorText,
  QUOTE_EDIT_COPY,
  QUOTE_SAVE_COPY,
  quoteAccess,
  quoteEditBanner,
} from './quotes';
import { toIsoDate, type RepositoryError } from './repository';

const signedIn: AuthState = { status: 'signed-in', account: { name: 'Lorna', email: 'l@example.com' }, problem: null };

describe('quoteAccess', () => {
  it('hides Quotes entirely while sign-in is not set up, whatever the Data API', () => {
    expect(quoteAccess({ status: 'unconfigured', reason: 'missing' }, true)).toBe('unavailable');
    expect(quoteAccess({ status: 'unconfigured', reason: 'invalid' }, false)).toBe('unavailable');
  });

  it('hides Quotes when there is no Data API, even when signed in', () => {
    expect(quoteAccess(signedIn, false)).toBe('unavailable');
    expect(quoteAccess({ status: 'signed-out', problem: null }, false)).toBe('unavailable');
  });

  it('follows the sign-in state once both are set up', () => {
    expect(quoteAccess({ status: 'checking' }, true)).toBe('checking');
    expect(quoteAccess({ status: 'signed-out', problem: 'unreachable' }, true)).toBe('signed-out');
    expect(quoteAccess(signedIn, true)).toBe('signed-in');
  });
});

describe('error text', () => {
  const errors: RepositoryError[] = [
    { kind: 'signed-out' },
    { kind: 'unreachable' },
    { kind: 'rejected', status: 500 },
    { kind: 'invalid-response' },
  ];

  it('gives each list failure plain words and no status codes', () => {
    for (const error of errors) expect(listErrorText(error)).not.toMatch(/\d{3}/);
    expect(listErrorText({ kind: 'signed-out' })).toMatch(/Sign in again/);
  });
});

describe('QUOTE_SAVE_COPY', () => {
  it('talks about Quotes, never Jobs', () => {
    const words = JSON.stringify({ ...QUOTE_SAVE_COPY, saved: QUOTE_SAVE_COPY.saved('Cruz wedding') });
    expect(words).toMatch(/Quote/);
    expect(words).not.toMatch(/Job/);
    expect(QUOTE_SAVE_COPY.saved('Cruz wedding')).toBe('Saved Quote: Cruz wedding');
  });
});

describe('formatEventDate', () => {
  it('shows the stored calendar day', () => {
    expect(formatEventDate(toIsoDate('2027-03-14')!)).toBe('Sun, Mar 14, 2027');
    expect(formatEventDate(toIsoDate('2027-01-01')!)).toBe('Fri, Jan 1, 2027');
  });
});

describe('Quote editing copy', () => {
  const errors: RepositoryError[] = [
    { kind: 'signed-out' },
    { kind: 'unreachable' },
    { kind: 'rejected', status: 500 },
    { kind: 'invalid-response' },
  ];

  it('says an edit updates the Quote rather than saving a new one', () => {
    expect(QUOTE_EDIT_COPY.trigger).toBe('Save changes');
    expect(QUOTE_EDIT_COPY.saved('Cruz wedding')).toBe('Updated Quote: Cruz wedding');
    expect(JSON.stringify({ ...QUOTE_EDIT_COPY, saved: '' })).not.toMatch(/Job/);
  });

  it('names the Quote and its date in the banner, and says what Cancel does', () => {
    const banner = quoteEditBanner('Cruz wedding', toIsoDate('2027-03-14')!);
    expect(banner.text).toMatch(/Cruz wedding/);
    expect(banner.text).toMatch(/Sun, Mar 14, 2027/);
    expect(banner.text).toMatch(/Cancel puts back/);
  });

  it('asks before deleting, by name, and warns it is permanent', () => {
    const q = deleteQuestion('Cruz wedding');
    expect(q.text).toMatch(/Cruz wedding/);
    expect(q.text).toMatch(/can't be undone/);
    expect(q.keep).not.toBe(q.confirm);
  });

  it('says a failed delete deleted nothing, in plain words', () => {
    for (const error of errors) {
      expect(deleteErrorText(error)).toMatch(/not deleted/);
      expect(deleteErrorText(error)).not.toMatch(/\d{3}/);
    }
    expect(deleteErrorText({ kind: 'not-found' })).toMatch(/already deleted/);
    // A Quote logged as a Job on another phone looks missing too (RLS), and isn't deleted.
    expect(deleteErrorText({ kind: 'not-found' })).toMatch(/deleted or logged as a Job on another phone/);
  });

  it('explains what is in the way of opening a Quote', () => {
    expect(busyText({ kind: 'job' })).toMatch(/logging a Job/);
    expect(busyText({ kind: 'quote', name: 'Reyes debut' })).toMatch(/Reyes debut/);
    expect(busyText({ kind: 'job-edit', name: 'Cruz wedding' })).toMatch(/changing the Job “Cruz wedding”/);
  });
});
