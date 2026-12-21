import { describe, expect, it } from 'vitest';
import { calculate, type CalculationInputs } from './calculate';
import {
  formatJobDate,
  formatMoney,
  formatMonth,
  groupJobsByMonth,
  jobBreakdown,
  jobsErrorText,
  profitClass,
} from './ledger';
import { defaultState } from './persistence';
import { toIsoDate, type Job, type RepositoryError } from './repository';

let n = 0;
function job(jobDate: string, netProfit: number, overrides: Partial<CalculationInputs> = {}, createdAt = '2026-12-20T00:00:00Z'): Job {
  const inputs = { ...defaultState(), ...overrides };
  const figures = { ...calculate(inputs), netProfit };
  n += 1;
  return { id: `j${n}`, name: `Job ${n}`, jobDate: toIsoDate(jobDate)!, createdAt, inputs, figures, quoteId: null };
}

describe('groupJobsByMonth', () => {
  it('is empty for no Jobs', () => {
    expect(groupJobsByMonth([])).toEqual([]);
  });

  it("splits months by the Job's own date, right at the boundary", () => {
    const lastOfNov = job('2026-11-30', 1000, {}, '2026-12-01T09:00:00Z');
    const firstOfDec = job('2026-12-01', 2000, {}, '2026-11-01T09:00:00Z');
    const months = groupJobsByMonth([lastOfNov, firstOfDec]);
    expect(months.map((m) => [m.key, m.label, m.netProfit])).toEqual([
      ['2026-12', 'December 2026', 2000],
      ['2026-11', 'November 2026', 1000],
    ]);
  });

  it('puts the newest month first and the newest Job first within it, whatever order they arrive in', () => {
    const a = job('2026-12-03', 1);
    const b = job('2026-12-19', 1);
    const c = job('2027-01-02', 1);
    const sameDayEarlier = job('2026-12-19', 1, {}, '2026-12-19T08:00:00Z');
    const months = groupJobsByMonth([a, b, c, sameDayEarlier]);
    expect(months.map((m) => m.key)).toEqual(['2027-01', '2026-12']);
    expect(months[1].jobs.map((j) => j.id)).toEqual([b.id, sameDayEarlier.id, a.id]);
  });

  it('totals every Mode together and counts losses against the month', () => {
    const months = groupJobsByMonth([
      job('2026-12-05', 11500, { mode: 'package' }),
      job('2026-12-12', 14900, { mode: 'retail' }),
      job('2026-12-13', -2350.5, { mode: 'percent' }),
    ]);
    expect(months).toHaveLength(1);
    expect(months[0].netProfit).toBe(24049.5);
  });

  it('can total to a loss', () => {
    expect(groupJobsByMonth([job('2026-10-01', -500), job('2026-10-02', 200)])[0].netProfit).toBe(-300);
  });

  it('adds centavos exactly', () => {
    expect(groupJobsByMonth([job('2026-12-01', 0.1), job('2026-12-02', 0.2)])[0].netProfit).toBe(0.3);
  });

  it('does not reorder the list it was given', () => {
    const list = [job('2026-01-01', 1), job('2026-02-01', 1)];
    const ids = list.map((j) => j.id);
    groupJobsByMonth(list);
    expect(list.map((j) => j.id)).toEqual(ids);
  });
});

describe('formatting', () => {
  it('shows months, dates and money plainly', () => {
    expect(formatMonth('2027-01')).toBe('January 2027');
    expect(formatJobDate(toIsoDate('2026-12-19')!)).toBe('Sat, Dec 19');
    expect(formatMoney(14900)).toBe('₱14,900');
    expect(formatMoney(-2350.5)).toBe('₱-2,350.5');
  });

  it('marks a loss distinctly from a profit', () => {
    expect(profitClass(-1)).toBe('is-loss');
    expect(profitClass(0)).toBe('is-profit');
    expect(profitClass(1)).toBe('is-profit');
  });
});

describe('jobBreakdown', () => {
  const misc = [
    { id: 'm1', name: 'Parking', type: 'flat' as const, amount: 250, unitCount: 0, unitPrice: 0 },
    { id: 'm2', name: 'Unused', type: 'unit' as const, amount: 0, unitCount: 0, unitPrice: 15 },
  ];
  const revenueItems = [{ id: 'r1', name: 'Magnets', type: 'unit' as const, amount: 0, unitCount: 20, unitPrice: 50 }];

  it('lists a Package Rental Job with its price, costs and custom rows', () => {
    const b = jobBreakdown(job('2026-12-01', 0, { mode: 'package', miscFees: misc, revenueItems }));
    expect(b.revenue).toEqual([{ label: 'Package price', amount: 15000 }]);
    expect(b.expenses.map((l) => [l.label, l.amount, l.detail])).toEqual([
      ['Prints', 1200, '100 prints × ₱12'],
      ['Staff', 1000, '2 people × ₱500'],
      ['Gas & travel', 1000, undefined],
      ['Parking', 250, undefined],
    ]);
  });

  it('lists a Retail Booth Job with sales, add-ons and the space rental', () => {
    const b = jobBreakdown(job('2026-12-01', 0, { mode: 'retail', miscFees: misc, revenueItems }));
    expect(b.revenue.map((l) => [l.label, l.amount, l.detail])).toEqual([
      ['Photo sales', 22500, '150 copies × ₱150'],
      ['Magnets', 1000, '20 × ₱50'],
    ]);
    expect(b.expenses.map((l) => l.label)).toEqual(['Space rental', 'Prints', 'Staff', 'Gas & travel', 'Parking']);
    expect(b.expenses[1]).toEqual({ label: 'Prints', amount: 1800, detail: '150 prints × ₱12' });
  });

  it("lists a Percentage Cut Job with the organizer's cut", () => {
    const b = jobBreakdown(job('2026-12-01', 0, { mode: 'percent' }));
    expect(b.expenses[0]).toEqual({ label: 'Organizer cut', amount: 4500, detail: '20% of revenue' });
  });

  it('shows the stored figures, not a fresh calculation', () => {
    const stored = job('2026-12-01', 0, { mode: 'package' });
    stored.figures = { ...stored.figures, breakdown: { ...stored.figures.breakdown, staffCost: 777 } };
    expect(jobBreakdown(stored).expenses.find((l) => l.label === 'Staff')?.amount).toBe(777);
  });
});

describe('jobsErrorText', () => {
  it('says plainly that the Ledger needs a connection when offline', () => {
    expect(jobsErrorText({ kind: 'unreachable' })).toMatch(/needs an internet connection/);
  });

  it('never shows a status code', () => {
    const errors: RepositoryError[] = [{ kind: 'signed-out' }, { kind: 'rejected', status: 500 }, { kind: 'invalid-response' }];
    for (const error of errors) expect(jobsErrorText(error)).not.toMatch(/\d{3}/);
  });
});
