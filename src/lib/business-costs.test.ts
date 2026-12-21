import { describe, expect, it } from 'vitest';
import {
  BUSINESS_COST_COPY,
  amountText,
  businessCostDeleteError,
  businessCostSaveError,
  parseAmount,
  readBusinessCostForm,
} from './business-costs';
import type { RepositoryError } from './repository';

describe('parseAmount', () => {
  it('reads pesos as people type them', () => {
    expect(parseAmount('2500')).toBe(2500);
    expect(parseAmount('2,500.50')).toBe(2500.5);
    expect(parseAmount(' ₱ 1,200 ')).toBe(1200);
    expect(parseAmount('0.3')).toBe(0.3);
  });

  it('refuses nothing, zero, negatives, words, more than two decimals and too much', () => {
    for (const text of ['', '0', '0.00', '-150', 'lots', '12.345', '1e3', '10000000000']) {
      expect(parseAmount(text)).toBeNull();
    }
    expect(parseAmount('9999999999.99')).toBe(9_999_999_999.99);
  });
});

describe('readBusinessCostForm', () => {
  it('gives a trimmed draft when everything is filled in', () => {
    expect(readBusinessCostForm('  Printer repair ', '2,500', '2026-12-03')).toEqual({
      ok: true,
      draft: { name: 'Printer repair', amount: 2500, paidOn: '2026-12-03' },
    });
  });

  it('reports the first problem in the order the fields appear', () => {
    expect(readBusinessCostForm(' ', 'x', '')).toEqual({ ok: false, problem: 'name' });
    expect(readBusinessCostForm('x'.repeat(121), '1', '2026-12-03')).toEqual({ ok: false, problem: 'name' });
    expect(readBusinessCostForm('Ink', '0', '')).toEqual({ ok: false, problem: 'amount' });
    expect(readBusinessCostForm('Ink', '150', '2026-02-30')).toEqual({ ok: false, problem: 'date' });
  });
});

describe('amountText', () => {
  it('fills the edit sheet the way the amount was typed', () => {
    expect([amountText(2500), amountText(2500.5), amountText(0.3)]).toEqual(['2500', '2500.50', '0.30']);
  });
});

describe('Business Cost words', () => {
  const errors: RepositoryError[] = [
    { kind: 'signed-out' },
    { kind: 'unreachable' },
    { kind: 'not-found' },
    { kind: 'rejected', status: 500 },
    { kind: 'invalid-response' },
  ];
  const everything = [
    ...Object.values(BUSINESS_COST_COPY).flatMap((value) =>
      typeof value === 'function' ? [value('Ink', '₱1')] : typeof value === 'string' ? [value] : Object.values(value),
    ),
    ...errors.map(businessCostSaveError),
    ...errors.map(businessCostDeleteError),
  ];

  it('never calls a Business Cost an expense or overhead', () => {
    for (const text of everything) expect(text).not.toMatch(/expense|overhead/i);
  });

  it('says plainly when nothing was saved or deleted, and never shows a status code', () => {
    for (const error of errors) {
      expect(businessCostSaveError(error)).toMatch(/not saved/);
      expect(businessCostSaveError(error)).not.toMatch(/\d{3}/);
      expect(businessCostDeleteError(error)).not.toMatch(/\d{3}/);
    }
    expect(businessCostDeleteError({ kind: 'unreachable' })).toMatch(/not deleted/);
  });
});
