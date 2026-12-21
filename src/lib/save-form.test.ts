import { describe, expect, it } from 'vitest';
import type { RepositoryError } from './repository';
import { readSaveForm, RECORD_NAME_MAX, saveErrorText } from './save-form';

describe('readSaveForm', () => {
  it('trims the name and keeps a real date', () => {
    expect(readSaveForm('  Cruz wedding ', '2027-03-14')).toEqual({ ok: true, name: 'Cruz wedding', date: '2027-03-14' });
  });

  it('asks for a name first, then a date', () => {
    expect(readSaveForm('   ', '')).toEqual({ ok: false, problem: 'name' });
    expect(readSaveForm('x'.repeat(RECORD_NAME_MAX + 1), '2027-03-14')).toEqual({ ok: false, problem: 'name' });
    expect(readSaveForm('Cruz wedding', '')).toEqual({ ok: false, problem: 'date' });
    expect(readSaveForm('Cruz wedding', '2027-02-30')).toEqual({ ok: false, problem: 'date' });
  });

  it('accepts a name of exactly the maximum length', () => {
    expect(readSaveForm('x'.repeat(RECORD_NAME_MAX), '2027-03-14').ok).toBe(true);
  });
});

describe('saveErrorText', () => {
  const errors: RepositoryError[] = [
    { kind: 'signed-out' },
    { kind: 'unreachable' },
    { kind: 'rejected', status: 500 },
    { kind: 'invalid-response' },
  ];

  it('always names the record and says it was not saved', () => {
    for (const error of errors) {
      expect(saveErrorText(error, 'Job')).toMatch(/Job was not saved/);
      expect(saveErrorText(error, 'Quote')).toMatch(/Quote was not saved/);
    }
  });

  it('gives each failure plain words and no status codes', () => {
    for (const error of errors) expect(saveErrorText(error, 'Job')).not.toMatch(/\d{3}/);
    expect(saveErrorText({ kind: 'unreachable' }, 'Job')).toMatch(/connection/);
    expect(saveErrorText({ kind: 'signed-out' }, 'Job')).toMatch(/Sign in again/);
  });
});

describe('a Quote that already became a Job', () => {
  it('says so in plain words', () => {
    expect(saveErrorText({ kind: 'rejected', status: 409 }, 'Job')).toBe(
      'That Quote has already been logged as a Job, so this Job was not saved.',
    );
  });
});

describe('saveErrorText for something that is gone', () => {
  it('says a Quote may have been logged as a Job, not only deleted', () => {
    const text = saveErrorText({ kind: 'not-found' }, 'Quote');
    expect(text).toMatch(/not saved/);
    expect(text).toMatch(/deleted or logged as a Job on another phone/);
  });

  it('keeps the plain wording for a Job or a Business Cost', () => {
    expect(saveErrorText({ kind: 'not-found' }, 'Job')).toBe(
      "This Job isn't there any more, so the changes were not saved. It may have been deleted on another phone.",
    );
  });
});
