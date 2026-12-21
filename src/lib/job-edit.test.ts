import { describe, expect, it } from 'vitest';
import { defaultState, type StorageLike } from './persistence';
import { clearJobEdit, loadJobEdit, JOB_EDIT_KEY, saveJobEdit, type StoredJobEdit } from './job-edit';
import { toIsoDate } from './repository';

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

const edit: StoredJobEdit = {
  job: { id: 'j-1', name: 'Cruz wedding', jobDate: toIsoDate('2027-03-14')! },
  before: { ...defaultState(), mode: 'retail', printsSoldQty: 321 },
};

describe('Job editing memory', () => {
  it('keeps the Job being edited and the earlier calculation until cleared', () => {
    const storage = memory();
    expect(loadJobEdit(storage)).toBeNull();
    saveJobEdit(edit, storage);
    expect(loadJobEdit(storage)).toEqual(edit);
    clearJobEdit(storage);
    expect(loadJobEdit(storage)).toBeNull();
  });

  it('is nothing at all when storage is missing or blocked', () => {
    expect(loadJobEdit(null)).toBeNull();
    expect(() => saveJobEdit(edit, throwing)).not.toThrow();
    expect(() => clearJobEdit(throwing)).not.toThrow();
    expect(loadJobEdit(throwing)).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['not an object', '[1]'],
    ['no Job', JSON.stringify({ before: edit.before })],
    ['a Job with no id', JSON.stringify({ ...edit, job: { ...edit.job, id: '' } })],
    ['an impossible date', JSON.stringify({ ...edit, job: { ...edit.job, jobDate: '2027-02-30' } })],
    ['no earlier calculation', JSON.stringify({ job: edit.job })],
  ])('ignores a stored value that is %s', (_label, raw) => {
    const storage = memory();
    storage.data.set(JOB_EDIT_KEY, raw);
    expect(loadJobEdit(storage)).toBeNull();
  });

  it('repairs a damaged earlier calculation field by field rather than dropping it', () => {
    const storage = memory();
    storage.data.set(JOB_EDIT_KEY, JSON.stringify({ ...edit, before: { ...edit.before, printCost: 'abc' } }));
    const loaded = loadJobEdit(storage);
    expect(loaded?.before.printsSoldQty).toBe(321);
    expect(loaded?.before.printCost).toBe(defaultState().printCost);
  });
});
