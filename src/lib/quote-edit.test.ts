import { describe, expect, it } from 'vitest';
import { defaultState, type StorageLike } from './persistence';
import { clearQuoteEdit, loadQuoteEdit, QUOTE_EDIT_KEY, saveQuoteEdit, type StoredQuoteEdit } from './quote-edit';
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

const edit: StoredQuoteEdit = {
  quote: { id: 'q-1', name: 'Cruz wedding', eventDate: toIsoDate('2027-03-14')! },
  before: { ...defaultState(), mode: 'retail', printsSoldQty: 321 },
};

describe('Quote editing memory', () => {
  it('keeps the Quote being edited and the earlier calculation until cleared', () => {
    const storage = memory();
    expect(loadQuoteEdit(storage)).toBeNull();
    saveQuoteEdit(edit, storage);
    expect(loadQuoteEdit(storage)).toEqual(edit);
    clearQuoteEdit(storage);
    expect(loadQuoteEdit(storage)).toBeNull();
  });

  it('is nothing at all when storage is missing or blocked', () => {
    expect(loadQuoteEdit(null)).toBeNull();
    expect(() => saveQuoteEdit(edit, throwing)).not.toThrow();
    expect(() => clearQuoteEdit(throwing)).not.toThrow();
    expect(loadQuoteEdit(throwing)).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['not an object', '[1]'],
    ['no Quote', JSON.stringify({ before: edit.before })],
    ['a Quote with no id', JSON.stringify({ ...edit, quote: { ...edit.quote, id: '' } })],
    ['an impossible date', JSON.stringify({ ...edit, quote: { ...edit.quote, eventDate: '2027-02-30' } })],
    ['no earlier calculation', JSON.stringify({ quote: edit.quote })],
  ])('ignores a stored value that is %s', (_label, raw) => {
    const storage = memory();
    storage.data.set(QUOTE_EDIT_KEY, raw);
    expect(loadQuoteEdit(storage)).toBeNull();
  });

  it('repairs a damaged earlier calculation field by field rather than dropping it', () => {
    const storage = memory();
    storage.data.set(QUOTE_EDIT_KEY, JSON.stringify({ ...edit, before: { ...edit.before, printCost: 'abc' } }));
    const loaded = loadQuoteEdit(storage);
    expect(loaded?.before.printsSoldQty).toBe(321);
    expect(loaded?.before.printCost).toBe(defaultState().printCost);
  });
});
