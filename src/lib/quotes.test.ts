import { describe, expect, it } from 'vitest';
import type { AuthState } from './auth';
import {
  formatEventDate,
  listErrorText,
  quoteAccess,
  QUOTE_NAME_MAX,
  readQuoteForm,
  saveErrorText,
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

describe('readQuoteForm', () => {
  it('trims the name and keeps a real date', () => {
    expect(readQuoteForm('  Cruz wedding ', '2027-03-14')).toEqual({
      ok: true,
      name: 'Cruz wedding',
      eventDate: '2027-03-14',
    });
  });

  it('asks for a name first, then a date', () => {
    expect(readQuoteForm('   ', '')).toEqual({ ok: false, problem: 'name' });
    expect(readQuoteForm('x'.repeat(QUOTE_NAME_MAX + 1), '2027-03-14')).toEqual({ ok: false, problem: 'name' });
    expect(readQuoteForm('Cruz wedding', '')).toEqual({ ok: false, problem: 'date' });
    expect(readQuoteForm('Cruz wedding', '2027-02-30')).toEqual({ ok: false, problem: 'date' });
  });

  it('accepts a name of exactly the maximum length', () => {
    expect(readQuoteForm('x'.repeat(QUOTE_NAME_MAX), '2027-03-14').ok).toBe(true);
  });
});

describe('error text', () => {
  const errors: RepositoryError[] = [
    { kind: 'signed-out' },
    { kind: 'unreachable' },
    { kind: 'rejected', status: 500 },
    { kind: 'invalid-response' },
  ];

  it('always says a failed save saved nothing', () => {
    for (const error of errors) expect(saveErrorText(error)).toMatch(/not saved/);
  });

  it('gives each failure plain words and no status codes', () => {
    for (const error of errors) {
      expect(saveErrorText(error)).not.toMatch(/\d{3}/);
      expect(listErrorText(error)).not.toMatch(/\d{3}/);
    }
    expect(saveErrorText({ kind: 'unreachable' })).toMatch(/connection/);
    expect(listErrorText({ kind: 'signed-out' })).toMatch(/Sign in again/);
  });
});

describe('formatEventDate', () => {
  it('shows the stored calendar day', () => {
    expect(formatEventDate(toIsoDate('2027-03-14')!)).toBe('Sun, Mar 14, 2027');
    expect(formatEventDate(toIsoDate('2027-01-01')!)).toBe('Fri, Jan 1, 2027');
  });
});
