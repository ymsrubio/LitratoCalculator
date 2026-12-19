import { describe, it, expect, afterEach } from 'vitest';
import {
  STORAGE_KEY,
  defaultState,
  loadState,
  saveState,
  clearState,
  getBrowserStorage,
  type StorageLike
} from './persistence';

/** An in-memory stand-in for localStorage, so these tests never touch a browser. */
function memoryStorage(seed: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...seed };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
    removeItem: (key: string) => {
      delete data[key];
    }
  };
}

/** A storage that fails the way private browsing and a full quota both do. */
function throwingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    }
  };
}

describe('defaultState', () => {
  it('matches the values the calculator ships with', () => {
    expect(defaultState()).toMatchObject({
      mode: 'package',
      rentalPrice: 15000,
      sellingPricePerPrint: 150,
      printsSoldQty: 150,
      spaceRentalCost: 3500,
      commissionRate: 20,
      printCost: 12,
      printQty: 100,
      employeeCost: 500,
      employeeCount: 2,
      transportCost: 1000
    });
  });

  it('hands back a fresh copy each call so callers cannot mutate the defaults', () => {
    const first = defaultState();
    first.miscFees.push({ id: 'x', name: 'X', type: 'flat', amount: 1, unitCount: 0, unitPrice: 0 });
    first.rentalPrice = 1;

    expect(defaultState().miscFees).toHaveLength(2);
    expect(defaultState().rentalPrice).toBe(15000);
  });
});

describe('saveState and loadState', () => {
  it('round-trips the full calculator state', () => {
    const storage = memoryStorage();
    const state = defaultState();
    state.mode = 'retail';
    state.rentalPrice = 42;
    state.miscFees = [{ id: 'a', name: 'Parking', type: 'flat', amount: 250, unitCount: 0, unitPrice: 0 }];
    state.revenueItems = [{ id: 'b', name: 'Frames', type: 'unit', amount: 0, unitCount: 3, unitPrice: 80 }];

    expect(saveState(state, storage)).toBe(true);
    expect(loadState(storage)).toEqual(state);
  });

  it('namespaces the stored key to this app', () => {
    const storage = memoryStorage();
    saveState(defaultState(), storage);

    expect(STORAGE_KEY).toMatch(/litrato/i);
    expect(Object.keys(storage.data)).toEqual([STORAGE_KEY]);
  });

  it('returns defaults when nothing has been stored yet', () => {
    expect(loadState(memoryStorage())).toEqual(defaultState());
  });

  it('returns defaults when storage is unavailable', () => {
    expect(loadState(null)).toEqual(defaultState());
  });

  it('degrades to defaults instead of throwing when reading throws', () => {
    expect(() => loadState(throwingStorage())).not.toThrow();
    expect(loadState(throwingStorage())).toEqual(defaultState());
  });

  it('reports failure instead of throwing when writing throws', () => {
    expect(() => saveState(defaultState(), throwingStorage())).not.toThrow();
    expect(saveState(defaultState(), throwingStorage())).toBe(false);
    expect(saveState(defaultState(), null)).toBe(false);
  });
});

describe('loadState validation', () => {
  it('falls back to defaults when the stored value is not JSON', () => {
    expect(loadState(memoryStorage({ [STORAGE_KEY]: 'not json {' }))).toEqual(defaultState());
  });

  it('falls back to defaults when the stored value is not an object', () => {
    expect(loadState(memoryStorage({ [STORAGE_KEY]: '"a string"' }))).toEqual(defaultState());
    expect(loadState(memoryStorage({ [STORAGE_KEY]: 'null' }))).toEqual(defaultState());
    expect(loadState(memoryStorage({ [STORAGE_KEY]: '[1,2,3]' }))).toEqual(defaultState());
  });

  it('replaces an unknown mode with the default mode', () => {
    const stored = JSON.stringify({ ...defaultState(), mode: 'ledger' });

    expect(loadState(memoryStorage({ [STORAGE_KEY]: stored })).mode).toBe('package');
  });

  it('replaces non-finite and non-numeric fields with their defaults', () => {
    const stored = JSON.stringify({
      ...defaultState(),
      rentalPrice: 'lots',
      printCost: null,
      employeeCount: Number.NaN,
      transportCost: 750
    });
    const loaded = loadState(memoryStorage({ [STORAGE_KEY]: stored }));

    expect(loaded.rentalPrice).toBe(15000);
    expect(loaded.printCost).toBe(12);
    expect(loaded.employeeCount).toBe(2);
    // A valid neighbour survives the corrupt ones.
    expect(loaded.transportCost).toBe(750);
  });

  it('keeps an empty row list, because deleting every row is a real choice', () => {
    const stored = JSON.stringify({ ...defaultState(), miscFees: [], revenueItems: [] });
    const loaded = loadState(memoryStorage({ [STORAGE_KEY]: stored }));

    expect(loaded.miscFees).toEqual([]);
    expect(loaded.revenueItems).toEqual([]);
  });

  it('falls back to the default rows when a row list is not an array', () => {
    const stored = JSON.stringify({ ...defaultState(), miscFees: 'nope' });

    expect(loadState(memoryStorage({ [STORAGE_KEY]: stored })).miscFees).toEqual(defaultState().miscFees);
  });

  it('drops rows that are not objects and repairs the fields of those that are', () => {
    const stored = JSON.stringify({
      ...defaultState(),
      miscFees: [
        null,
        'row',
        { id: 'keep', name: 'Parking', type: 'flat', amount: 250, unitCount: 0, unitPrice: 0 },
        { id: 'repair', name: 'Ice', type: 'weird', amount: 'x', unitCount: 2, unitPrice: 30 }
      ]
    });
    const loaded = loadState(memoryStorage({ [STORAGE_KEY]: stored }));

    expect(loaded.miscFees).toEqual([
      { id: 'keep', name: 'Parking', type: 'flat', amount: 250, unitCount: 0, unitPrice: 0 },
      { id: 'repair', name: 'Ice', type: 'flat', amount: 0, unitCount: 2, unitPrice: 30 }
    ]);
  });

  it('gives a row a usable id and name when they are missing', () => {
    const stored = JSON.stringify({
      ...defaultState(),
      revenueItems: [{ type: 'unit', unitCount: 2, unitPrice: 50 }]
    });
    const [row] = loadState(memoryStorage({ [STORAGE_KEY]: stored })).revenueItems;

    expect(row.id).toBeTypeOf('string');
    expect(row.id.length).toBeGreaterThan(0);
    expect(row.name).toBeTypeOf('string');
    expect(row.name.length).toBeGreaterThan(0);
    expect(row.unitPrice).toBe(50);
  });

  it('ignores stored keys the calculator does not use', () => {
    const stored = JSON.stringify({ ...defaultState(), somethingElse: 'ignored' });

    expect(loadState(memoryStorage({ [STORAGE_KEY]: stored }))).toEqual(defaultState());
  });
});

describe('clearState', () => {
  it('removes only this app\'s key', () => {
    const storage = memoryStorage({ 'someone-elses-key': 'keep me' });
    saveState(defaultState(), storage);
    clearState(storage);

    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(storage.getItem('someone-elses-key')).toBe('keep me');
    expect(loadState(storage)).toEqual(defaultState());
  });

  it('does not throw when storage is unavailable or failing', () => {
    expect(() => clearState(null)).not.toThrow();
    expect(() => clearState(throwingStorage())).not.toThrow();
  });
});

describe('getBrowserStorage', () => {
  it('returns null rather than throwing when there is no reachable localStorage', () => {
    // These tests run in Node, where `localStorage` is absent — the same shape of
    // failure a browser presents when storage is blocked outright.
    expect(getBrowserStorage()).toBeNull();
  });
});

describe('when merely reading localStorage throws, as in a Safari private window', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  function blockStorageAccess() {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      }
    });
  }

  it('loads the shipped defaults', () => {
    blockStorageAccess();

    expect(loadState()).toEqual(defaultState());
  });

  it('reports a refused save instead of throwing', () => {
    blockStorageAccess();

    expect(saveState(defaultState())).toBe(false);
  });

  it('clears without throwing', () => {
    blockStorageAccess();

    expect(() => clearState()).not.toThrow();
  });
});
