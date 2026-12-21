/**
 * The rules and words for recording a Business Cost (CONTEXT.md § Business
 * Cost, issue #30), kept React-free so they are tested without rendering.
 * The glossary keeps "expenses" for a Job's own costs, so nothing here, or in
 * the UI that shows it, calls a Business Cost an expense or overhead.
 */

import { RECORD_NAME_MAX, saveErrorText } from './save-form';
import { toIsoDate, type BusinessCostDraft, type RepositoryError } from './repository';

/** The most `numeric(12, 2)` holds, in pesos. */
export const BUSINESS_COST_MAX = 9_999_999_999.99;

/**
 * Reads a typed amount in pesos, e.g. `2500`, `2,500.50` or `₱ 2,500`. Null
 * unless it is more than zero, at most two decimals, and fits the column.
 */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[₱,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  return amount > 0 && amount <= BUSINESS_COST_MAX ? amount : null;
}

export type BusinessCostField = 'name' | 'amount' | 'date';

export type BusinessCostFormResult =
  | { ok: true; draft: BusinessCostDraft }
  | { ok: false; problem: BusinessCostField };

/** Checks the sheet's name, amount and date paid, in the order they appear. */
export function readBusinessCostForm(name: string, amount: string, date: string): BusinessCostFormResult {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.length > RECORD_NAME_MAX) return { ok: false, problem: 'name' };
  const pesos = parseAmount(amount);
  if (pesos === null) return { ok: false, problem: 'amount' };
  const paidOn = toIsoDate(date);
  if (!paidOn) return { ok: false, problem: 'date' };
  return { ok: true, draft: { name: trimmed, amount: pesos, paidOn } };
}

/** An amount as typed into the sheet when editing: `2500.5` → `2500.50`. */
export const amountText = (amount: number) => (Number.isInteger(amount) ? String(amount) : amount.toFixed(2));

export const BUSINESS_COST_COPY = {
  add: 'Add a Business Cost',
  addNote: 'Money spent on the business itself, like equipment, repairs and supplies. It comes off that month\u2019s profit.',
  addTitle: 'Add a Business Cost',
  editTitle: 'Change this Business Cost',
  intro: 'For something the business paid for that isn\u2019t part of one Job, like equipment, repairs or supplies.',
  nameLabel: 'What was it for?',
  namePlaceholder: 'e.g. Printer repair',
  amountLabel: 'Amount paid (₱)',
  dateLabel: 'Date paid',
  problems: {
    name: 'Give it a name of up to 120 characters.',
    amount: 'Enter the amount paid in pesos, more than ₱0, like 2500 or 2,500.50.',
    date: 'Pick the date it was paid.',
  } satisfies Record<BusinessCostField, string>,
  submitAdd: 'Save Business Cost',
  submitEdit: 'Save changes',
  cancel: 'Cancel',
  delete: 'Delete',
  kind: 'Business Cost',
  added: (name: string) => `Added Business Cost: ${name}`,
  updated: (name: string) => `Updated Business Cost: ${name}`,
  deleted: (name: string) => `Deleted Business Cost: ${name}`,
  deleteTitle: 'Delete this Business Cost?',
  deleteText: (name: string) => `\u201c${name}\u201d will be removed from the Ledger, and its month\u2019s profit goes back up. This can\u2019t be undone.`,
  keep: 'Keep it',
  confirmDelete: 'Delete',
  /** Under a month's total when it has Business Costs. */
  split: (jobs: string, costs: string) => `Jobs ${jobs} \u2212 Business Costs ${costs}`,
};

/** A failed save says nothing was saved; the record is called a Business Cost. */
export const businessCostSaveError = (error: RepositoryError) => saveErrorText(error, 'Business Cost');

/** A failed delete says the Business Cost is still there. */
export function businessCostDeleteError(error: RepositoryError): string {
  switch (error.kind) {
    case 'not-found':
      return 'This Business Cost was already deleted, maybe on another phone.';
    case 'unreachable':
      return 'Couldn\u2019t reach the server, so the Business Cost was not deleted. Check your connection and try again.';
    case 'signed-out':
      return 'Your sign-in has run out, so the Business Cost was not deleted. Sign in again on the Account tab.';
    default:
      return 'Something went wrong and the Business Cost was not deleted. Please try again.';
  }
}
