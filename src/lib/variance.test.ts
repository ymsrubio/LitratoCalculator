import { describe, expect, it } from 'vitest';
import { calculate, type CalculationBreakdown, type CalculationResult } from './calculate';
import { defaultState } from './persistence';
import { toIsoDate, type Job, type Quote } from './repository';
import { effectClass, jobsMissingQuote, jobVariance, variancesByJob } from './variance';

const inputs = defaultState();
const zero: CalculationBreakdown = {
  photoSales: 0, printsCost: 0, staffCost: 0, organizerCut: 0, spaceRentalCost: 0, transportCost: 0, totalMiscCost: 0, totalCustomRevenue: 0,
};

function figures(gross: number, parts: Partial<CalculationBreakdown> = {}): CalculationResult {
  const breakdown = { ...zero, ...parts };
  const totalExpenses =
    breakdown.printsCost + breakdown.staffCost + breakdown.organizerCut + breakdown.spaceRentalCost + breakdown.transportCost + breakdown.totalMiscCost;
  const netProfit = gross - totalExpenses;
  return { grossRevenue: gross, totalExpenses, netProfit, profitMargin: (netProfit / gross) * 100, breakEvenCopies: null, breakdown };
}

const quote = (id: string, f: CalculationResult): Quote => ({
  id, name: 'Cruz wedding', eventDate: toIsoDate('2026-12-14')!, createdAt: '2026-12-01T00:00:00Z', inputs, figures: f,
});
const job = (id: string, quoteId: string | null, f: CalculationResult): Job => ({
  id, name: 'Cruz wedding', jobDate: toIsoDate('2026-12-14')!, createdAt: '2026-12-15T00:00:00Z', inputs, figures: f, quoteId,
});

describe('jobVariance', () => {
  it('is the Job net profit minus the Quote net profit, as stored', () => {
    const v = jobVariance(job('j', 'q', figures(16000, { printsCost: 1200, staffCost: 1000 })), quote('q', figures(15000, { printsCost: 1200, staffCost: 1000 })));
    expect(v).toMatchObject({ predicted: 12800, actual: 13800, difference: 1000, effect: 'better', words: '₱1,000 better than quoted' });
  });

  it("uses the Quote's stored figures, never a recalculation from its inputs", () => {
    // Stored when the Quote was made; today's formulas would give something else.
    const stored = { ...figures(15000), netProfit: 9999.99 };
    expect(calculate(inputs).netProfit).not.toBe(9999.99);
    const v = jobVariance(job('j', 'q', figures(15000)), quote('q', stored));
    expect(v?.predicted).toBe(9999.99);
    expect(v?.difference).toBe(5000.01);
  });

  it('says worse, and colours it as a loss, when the Job made less than quoted', () => {
    const v = jobVariance(job('j', 'q', figures(12000, { staffCost: 2500 })), quote('q', figures(15000, { staffCost: 1000 })))!;
    expect([v.difference, v.effect, v.words, effectClass(v.effect)]).toEqual([-4500, 'worse', '₱4,500 worse than quoted', 'is-loss']);
  });

  it('says exactly as quoted when nothing changed', () => {
    const f = figures(15000, { printsCost: 1200 });
    const v = jobVariance(job('j', 'q', f), quote('q', f))!;
    expect([v.difference, v.effect, v.words, v.lines]).toEqual([0, 'same', 'Exactly as quoted', []]);
  });

  it('is null for a Job with no Quote, which is not a variance of zero', () => {
    expect(jobVariance(job('j', null, figures(15000)), quote('q', figures(15000)))).toBeNull();
  });

  it('is null when the Quote given is not the one the Job came from, or is missing', () => {
    expect(jobVariance(job('j', 'q', figures(15000)), quote('other', figures(15000)))).toBeNull();
    expect(jobVariance(job('j', 'q', figures(15000)), undefined)).toBeNull();
  });

  it('is exact to the centavo', () => {
    const v = jobVariance(job('j', 'q', figures(0.3)), quote('q', figures(0.1)))!;
    expect(v.difference).toBe(0.2);
    expect(jobVariance(job('j', 'q', figures(10000.1)), quote('q', figures(10000.3)))!.difference).toBe(-0.2);
  });

  it('follows the Job when its figures change, and never touches the Quote', () => {
    const q = quote('q', figures(15000, { staffCost: 1000 }));
    const before = structuredClone(q);
    const first = jobVariance(job('j', 'q', figures(15000, { staffCost: 1000 })), q)!;
    const edited = jobVariance(job('j', 'q', figures(17000, { staffCost: 1000 })), q)!;
    expect([first.difference, edited.difference]).toEqual([0, 2000]);
    expect(q).toEqual(before);
  });
});

describe('variance lines', () => {
  it('lists only the lines that differed, with money in and money out read the right way round', () => {
    const quoted = figures(15000, { photoSales: 15000, printsCost: 1200, staffCost: 1000, transportCost: 1000 });
    const real = figures(16500, { photoSales: 16500, printsCost: 1500, staffCost: 1000, transportCost: 800 });
    const v = jobVariance(job('j', 'q', real), quote('q', quoted))!;
    expect(v.lines.map((l) => [l.label, l.difference, l.effect, l.words])).toEqual([
      ['Revenue', 1500, 'better', '₱1,500 more than quoted'],
      ['Photo sales', 1500, 'better', '₱1,500 more than quoted'],
      ['Prints', 300, 'worse', '₱300 more than quoted'],
      ['Gas & travel', -200, 'better', '₱200 less than quoted'],
      ['Total expenses', 100, 'worse', '₱100 more than quoted'],
    ]);
  });

  it('shows centavos in the words', () => {
    const v = jobVariance(job('j', 'q', figures(100, { printsCost: 10.5 })), quote('q', figures(100, { printsCost: 10.25 })))!;
    expect(v.lines.find((l) => l.label === 'Prints')?.words).toBe('₱0.25 more than quoted');
    expect(v.words).toBe('₱0.25 worse than quoted');
  });
});

describe('variancesByJob', () => {
  it('pairs each Job with its own Quote and leaves Jobs with no Quote out', () => {
    const jobs = [job('j1', 'q1', figures(16000)), job('j2', null, figures(9000)), job('j3', 'q-gone', figures(1))];
    const map = variancesByJob(jobs, [quote('q1', figures(15000)), quote('q9', figures(1))]);
    expect([...map.keys()]).toEqual(['j1']);
    expect(map.get('j1')?.difference).toBe(1000);
  });
});

describe('jobsMissingQuote', () => {
  it('names only the Jobs whose Quote is not among those read, never a Job with no Quote', () => {
    const jobs = [job('j1', 'q1', figures(16000)), job('j2', 'q-gone', figures(9000)), job('j3', null, figures(5000))];
    const missing = jobsMissingQuote(jobs, [quote('q1', figures(15000))]);
    expect([...missing]).toEqual(['j2']);
    expect(variancesByJob(jobs, [quote('q1', figures(15000))]).has('j2')).toBe(false);
  });
});
