import { describe, expect, it } from 'vitest';
import type { AuthState } from './auth';
import { formatEventDate, listErrorText, QUOTE_SAVE_COPY, quoteAccess } from './quotes';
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
