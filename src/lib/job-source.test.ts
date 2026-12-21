import { describe, expect, it } from 'vitest';
import type { StorageLike } from './persistence';
import { clearJobSource, JOB_SOURCE_KEY, loadJobSource, saveJobSource } from './job-source';
import { toIsoDate } from './repository';

function memory(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const blocked: StorageLike = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
  removeItem: () => { throw new Error('blocked'); },
};

describe('Job source memory', () => {
  it('keeps the Quote a Job is logged from until cleared', () => {
    const storage = memory();
    const quote = { id: 'q-1', name: 'Cruz wedding', eventDate: toIsoDate('2027-03-14')! };
    expect(loadJobSource(storage)).toBeNull();
    saveJobSource(quote, storage);
    expect(loadJobSource(storage)).toEqual(quote);
    clearJobSource(storage);
    expect(loadJobSource(storage)).toBeNull();
  });

  it('reads nothing back from junk or a bad date, and never throws', () => {
    const storage = memory();
    storage.setItem(JOB_SOURCE_KEY, '{oops');
    expect(loadJobSource(storage)).toBeNull();
    storage.setItem(JOB_SOURCE_KEY, JSON.stringify({ id: 'q-1', name: 'X', eventDate: '2027-02-30' }));
    expect(loadJobSource(storage)).toBeNull();
    expect(loadJobSource(blocked)).toBeNull();
    expect(() => saveJobSource({ id: 'q', name: 'n', eventDate: toIsoDate('2027-01-01')! }, blocked)).not.toThrow();
    expect(() => clearJobSource(blocked)).not.toThrow();
  });
});
