import { describe, expect, it } from 'vitest';
import { calculate, type CalculationInputs } from './calculate';
import {
  formatJobDate,
  formatMoney,
  formatMonth,
  groupLedgerByMonth,
  jobBreakdown,
  ledgerErrorText,
  profitClass,
} from './ledger';
import { defaultState } from './persistence';
import { toIsoDate, type BusinessCost, type Job, type RepositoryError } from './repository';

let n = 0;
function job(jobDate: string, netProfit: number, overrides: Partial<CalculationInputs> = {}, createdAt = '2026-12-20T00:00:00Z'): Job {
  const inputs = { ...defaultState(), ...overrides };
  const figures = { ...calculate(inputs), netProfit };
  n += 1;
  return { id: `j${n}`, name: `Job ${n}`, jobDate: toIsoDate(jobDate)!, createdAt, inputs, figures, quoteId: null };
}

describe('groupLedgerByMonth', () => {
  it('is empty for no Jobs', () => {
    expect(groupLedgerByMonth([])).toEqual([]);
  });

  it("splits months by the Job's own date, right at the boundary", () => {
    const lastOfNov = job('2026-11-30', 1000, {}, '2026-12-01T09:00:00Z');
    const firstOfDec = job('2026-12-01', 2000, {}, '2026-11-01T09:00:00Z');
    const months = groupLedgerByMonth([lastOfNov, firstOfDec]);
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
    const months = groupLedgerByMonth([a, b, c, sameDayEarlier]);
    expect(months.map((m) => m.key)).toEqual(['2027-01', '2026-12']);
    expect(months[1].jobs.map((j) => j.id)).toEqual([b.id, sameDayEarlier.id, a.id]);
  });

  it('totals every Mode together and counts losses against the month', () => {
    const months = groupLedgerByMonth([
      job('2026-12-05', 11500, { mode: 'package' }),
      job('2026-12-12', 14900, { mode: 'retail' }),
      job('2026-12-13', -2350.5, { mode: 'percent' }),
    ]);
    expect(months).toHaveLength(1);
    expect(months[0].netProfit).toBe(24049.5);
  });

  it('can total to a loss', () => {
    expect(groupLedgerByMonth([job('2026-10-01', -500), job('2026-10-02', 200)])[0].netProfit).toBe(-300);
  });

  it('adds centavos exactly', () => {
    expect(groupLedgerByMonth([job('2026-12-01', 0.1), job('2026-12-02', 0.2)])[0].netProfit).toBe(0.3);
  });

  it('does not reorder the list it was given', () => {
    const list = [job('2026-01-01', 1), job('2026-02-01', 1)];
    const ids = list.map((j) => j.id);
    groupLedgerByMonth(list);
    expect(list.map((j) => j.id)).toEqual(ids);
  });
});

function cost(paidOn: string, amount: number, createdAt = '2026-12-20T00:00:00Z'): BusinessCost {
  n += 1;
  return { id: `c${n}`, name: `Cost ${n}`, amount, paidOn: toIsoDate(paidOn)!, createdAt };
}

describe('groupLedgerByMonth with Business Costs', () => {
  it("takes each month's Business Costs away from its Jobs' net profit", () => {
    const [month] = groupLedgerByMonth(
      [job('2026-12-05', 11500, { mode: 'package' }), job('2026-12-12', 14900, { mode: 'retail' })],
      [cost('2026-12-03', 2500), cost('2026-12-20', 1200.75)],
    );
    expect([month.jobsProfit, month.businessCosts, month.netProfit]).toEqual([26400, 3700.75, 22699.25]);
  });

  it('puts a Business Cost in the month of the day it was paid, right at the boundary', () => {
    const months = groupLedgerByMonth([job('2026-12-01', 1000)], [cost('2026-11-30', 300), cost('2026-12-31', 50)]);
    expect(months.map((m) => [m.key, m.businessCosts, m.netProfit])).toEqual([
      ['2026-12', 50, 950],
      ['2026-11', 300, -300],
    ]);
  });

  it('shows a month with Business Costs and no Jobs as a loss', () => {
    const months = groupLedgerByMonth([job('2026-12-05', 5000)], [cost('2026-10-14', 899.5)]);
    expect(months.map((m) => [m.label, m.jobs.length, m.netProfit])).toEqual([
      ['December 2026', 1, 5000],
      ['October 2026', 0, -899.5],
    ]);
    expect(groupLedgerByMonth([], [cost('2027-01-02', 10)])).toMatchObject([{ key: '2027-01', netProfit: -10 }]);
  });

  it('orders Jobs and Business Costs together by date, newest first, keeping them apart by kind', () => {
    const early = job('2026-12-02', 1);
    const late = job('2026-12-19', 1, {}, '2026-12-19T08:00:00Z');
    const between = cost('2026-12-10', 1);
    const sameDayLater = cost('2026-12-19', 1, '2026-12-19T09:00:00Z');
    const [month] = groupLedgerByMonth([early, late], [between, sameDayLater]);
    expect(month.entries.map((e) => [e.kind, e.kind === 'job' ? e.job.id : e.cost.id])).toEqual([
      ['business-cost', sameDayLater.id],
      ['job', late.id],
      ['business-cost', between.id],
      ['job', early.id],
    ]);
    expect(month.jobs.map((j) => j.id)).toEqual([late.id, early.id]);
  });

  it('subtracts centavos exactly', () => {
    const [month] = groupLedgerByMonth([job('2026-12-01', 0.3)], [cost('2026-12-02', 0.1), cost('2026-12-03', 0.2)]);
    expect(month.netProfit).toBe(0);
    expect(month.businessCosts).toBe(0.3);
  });

  it('never shifts a date across a month in any time zone', () => {
    // Node re-reads TZ when it is set; src has no Node types, hence the cast.
    const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
    const before = env.TZ;
    try {
      for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Manila']) {
        env.TZ = tz;
        const months = groupLedgerByMonth([], [cost('2026-12-01', 1), cost('2026-11-30', 1)]);
        expect(months.map((m) => [m.key, m.label])).toEqual([
          ['2026-12', 'December 2026'],
          ['2026-11', 'November 2026'],
        ]);
      }
    } finally {
      if (before === undefined) delete env.TZ;
      else env.TZ = before;
    }
  });
});

describe('formatting', () => {
  it('shows months, dates and money plainly', () => {
    expect(formatMonth('2027-01')).toBe('January 2027');
    expect(formatJobDate(toIsoDate('2026-12-19')!)).toBe('Sat, Dec 19');
    expect(formatMoney(14900)).toBe('₱14,900');
    expect(formatMoney(-2350.5)).toBe('−₱2,350.50');
    expect(formatMoney(-1250)).toBe('−₱1,250');
    expect(formatMoney(-0.001)).toBe('₱0');
    expect(formatMoney(0.3)).toBe('₱0.30');
    expect(formatMoney(2500.001)).toBe('₱2,500');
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

describe('ledgerErrorText', () => {
  it('says plainly that the Ledger needs a connection when offline', () => {
    expect(ledgerErrorText({ kind: 'unreachable' })).toMatch(/needs an internet connection/);
  });

  it('never shows a status code', () => {
    const errors: RepositoryError[] = [{ kind: 'signed-out' }, { kind: 'rejected', status: 500 }, { kind: 'invalid-response' }];
    for (const error of errors) expect(ledgerErrorText(error)).not.toMatch(/\d{3}/);
  });
});
