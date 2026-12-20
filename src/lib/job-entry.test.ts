import { describe, expect, it } from 'vitest';
import { defaultState, type StorageLike } from './persistence';
import { clearJobEntryBefore, JOB_ENTRY_KEY, loadJobEntryBefore, saveJobEntryBefore } from './job-entry';

function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const throwing: StorageLike = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

describe('Job entry memory', () => {
  it('keeps the calculation from before Job entry until it is cleared', () => {
    const storage = memory();
    const before = { ...defaultState(), mode: 'retail' as const, printsSoldQty: 321 };
    expect(loadJobEntryBefore(storage)).toBeNull();
    saveJobEntryBefore(before, storage);
    expect(loadJobEntryBefore(storage)).toEqual(before);
    clearJobEntryBefore(storage);
    expect(loadJobEntryBefore(storage)).toBeNull();
  });

  it('reads nothing back from junk, and repairs bad fields to defaults', () => {
    const storage = memory();
    storage.setItem(JOB_ENTRY_KEY, '{not json');
    expect(loadJobEntryBefore(storage)).toBeNull();
    storage.setItem(JOB_ENTRY_KEY, '[]');
    expect(loadJobEntryBefore(storage)).toBeNull();
    storage.setItem(JOB_ENTRY_KEY, JSON.stringify({ mode: 'retail', printsSoldQty: 'lots' }));
    expect(loadJobEntryBefore(storage)).toMatchObject({ mode: 'retail', printsSoldQty: defaultState().printsSoldQty });
  });

  it('never throws when storage is missing or blocked', () => {
    expect(loadJobEntryBefore(null)).toBeNull();
    expect(loadJobEntryBefore(throwing)).toBeNull();
    expect(() => saveJobEntryBefore(defaultState(), throwing)).not.toThrow();
    expect(() => clearJobEntryBefore(throwing)).not.toThrow();
  });
});
