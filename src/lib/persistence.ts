/**
 * Persisting the in-progress calculation to browser storage, kept free of React
 * so it can be tested directly.
 *
 * Two rules shape everything here. Storage may be absent, blocked, or full at
 * any moment — private browsing throws on the very first access — so no call
 * into it is ever made outside a try/catch. And whatever comes back out is
 * untrusted text: an older release, another tab, or a hand-edited value can all
 * produce something that is not the state we wrote, so every field is checked
 * and a bad one degrades to its default rather than reaching the arithmetic.
 */

import type { CalculationInputs, LineItem, Mode } from './calculate';

/** Namespaced so the key cannot collide with anything else on the origin. */
export const STORAGE_KEY = 'litrato-calculator:calculator-state:v1';

/*
 * What gets persisted is exactly `CalculationInputs` — the active Mode, every
 * number, and the custom Misc Fee and Revenue rows — and deliberately nothing
 * else. Transient UI (toasts, the half-filled "add a row" form) is not part of
 * it. Reusing that type rather than declaring a parallel one means a new input
 * cannot be added to the arithmetic and forgotten by the autosave.
 */

/** The slice of the Storage interface this module uses. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const MODES: readonly Mode[] = ['package', 'retail', 'percent'];

/**
 * The values the calculator ships with, and the fallback for anything that fails
 * validation. Returned fresh each call so a caller mutating its state — which
 * `handleReset` and React both do — cannot corrupt the defaults for everyone.
 */
export function defaultState(): CalculationInputs {
  return {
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
    transportCost: 1000,
    miscFees: [
      { id: 'default-food', name: 'Food / Crew Meals', type: 'unit', amount: 0, unitCount: 2, unitPrice: 150 },
      { id: 'default-magnet-cost', name: 'Magnet Cost / Production', type: 'unit', amount: 0, unitCount: 0, unitPrice: 15 }
    ],
    revenueItems: [
      { id: 'default-magnet', name: 'Magnet Add-ons', type: 'unit', amount: 0, unitCount: 0, unitPrice: 50 }
    ]
  };
}

/**
 * The browser's localStorage, or null when it cannot be reached. Merely touching
 * the property throws in a Safari private window and when site data is blocked,
 * so the access itself is guarded rather than the calls that follow.
 */
export function getBrowserStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function sanitizeLineItem(value: Record<string, unknown>, index: number): LineItem {
  return {
    // Position is enough to keep the restored rows distinct from each other,
    // and unlike a random id it keeps `loadState` pure.
    id: stringOr(value.id, `restored-${index}`),
    name: stringOr(value.name, 'Item'),
    type: value.type === 'unit' ? 'unit' : 'flat',
    amount: numberOr(value.amount, 0),
    unitCount: numberOr(value.unitCount, 0),
    unitPrice: numberOr(value.unitPrice, 0)
  };
}

/**
 * An empty list is kept as-is: deleting every row is a real choice, and quietly
 * restoring the default rows would undo it on every reload.
 */
function sanitizeLineItems(value: unknown, fallback: LineItem[]): LineItem[] {
  if (!Array.isArray(value)) return fallback;
  return value.filter(isRecord).map(sanitizeLineItem);
}

/** Rebuilds a trustworthy state field by field, dropping anything unrecognised. */
export function sanitizeState(value: unknown): CalculationInputs {
  const defaults = defaultState();
  if (!isRecord(value)) return defaults;

  return {
    mode: MODES.includes(value.mode as Mode) ? (value.mode as Mode) : defaults.mode,
    rentalPrice: numberOr(value.rentalPrice, defaults.rentalPrice),
    sellingPricePerPrint: numberOr(value.sellingPricePerPrint, defaults.sellingPricePerPrint),
    printsSoldQty: numberOr(value.printsSoldQty, defaults.printsSoldQty),
    spaceRentalCost: numberOr(value.spaceRentalCost, defaults.spaceRentalCost),
    commissionRate: numberOr(value.commissionRate, defaults.commissionRate),
    printCost: numberOr(value.printCost, defaults.printCost),
    printQty: numberOr(value.printQty, defaults.printQty),
    employeeCost: numberOr(value.employeeCost, defaults.employeeCost),
    employeeCount: numberOr(value.employeeCount, defaults.employeeCount),
    transportCost: numberOr(value.transportCost, defaults.transportCost),
    miscFees: sanitizeLineItems(value.miscFees, defaults.miscFees),
    revenueItems: sanitizeLineItems(value.revenueItems, defaults.revenueItems)
  };
}

/**
 * The stored calculation, or the shipped defaults when there is nothing stored,
 * storage is unreachable, or what was stored no longer parses.
 */
export function loadState(storage: StorageLike | null = getBrowserStorage()): CalculationInputs {
  if (!storage) return defaultState();

  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return defaultState();
  }
  if (raw === null) return defaultState();

  try {
    return sanitizeState(JSON.parse(raw));
  } catch {
    return defaultState();
  }
}

/** Writes the calculation. Returns false when storage refused it — a full quota,
 * a private window — which is not an error the user needs to hear about. */
export function saveState(
  state: CalculationInputs,
  storage: StorageLike | null = getBrowserStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Forgets the stored calculation, leaving every other key on the origin alone. */
export function clearState(storage: StorageLike | null = getBrowserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to recover: the state is already unreadable to us.
  }
}
