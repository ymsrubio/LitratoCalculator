/**
 * A Job's variance from its Quote (CONTEXT.md § Ledger, issue #31): how far
 * what really happened landed from what was predicted. Kept React-free so it
 * is tested without rendering.
 *
 * Both sides are STORED figures: the Job's, and the Quote's as saved when it
 * was made. Nothing is recalculated, so a later formula change can never
 * rewrite what was predicted. A Job with no Quote has no variance at all
 * (null), which is not the same as a variance of zero.
 */

import type { CalculationBreakdown, CalculationResult } from './calculate';
import type { Job, Quote } from './repository';
import { formatMoney } from './ledger';

/** Whether a difference helped profit, hurt it, or there was none. */
export type Effect = 'better' | 'worse' | 'same';

export interface VarianceLine {
  label: string;
  /** Money in (more is better) or money out (more is worse). */
  kind: 'in' | 'out';
  predicted: number;
  actual: number;
  /** `actual - predicted`, exact to the centavo. */
  difference: number;
  effect: Effect;
  /** e.g. `₱500 more than quoted`. */
  words: string;
}

export interface JobVariance {
  quoteId: string;
  quoteName: string;
  /** The Quote's stored net profit. */
  predicted: number;
  /** The Job's stored net profit. */
  actual: number;
  /** `actual - predicted`, exact to the centavo: the variance itself. */
  difference: number;
  effect: Effect;
  /** e.g. `₱1,500 better than quoted`, or `Exactly as quoted`. */
  words: string;
  /** The lines that differed, in breakdown order; matching lines are left out. */
  lines: VarianceLine[];
}

const toCentavos = (value: number) => Math.round(value * 100);

/** The breakdown parts compared line by line, in the order the breakdown shows them. */
const PARTS: readonly { field: keyof CalculationBreakdown; label: string; kind: 'in' | 'out' }[] = [
  { field: 'photoSales', label: 'Photo sales', kind: 'in' },
  { field: 'totalCustomRevenue', label: 'Other income', kind: 'in' },
  { field: 'organizerCut', label: 'Organizer cut', kind: 'out' },
  { field: 'spaceRentalCost', label: 'Space rental', kind: 'out' },
  { field: 'printsCost', label: 'Prints', kind: 'out' },
  { field: 'staffCost', label: 'Staff', kind: 'out' },
  { field: 'transportCost', label: 'Gas & travel', kind: 'out' },
  { field: 'totalMiscCost', label: 'Other costs', kind: 'out' },
];

function effectOf(differenceCentavos: number, kind: 'in' | 'out'): Effect {
  if (differenceCentavos === 0) return 'same';
  const up = differenceCentavos > 0;
  return up === (kind === 'in') ? 'better' : 'worse';
}

function compare(label: string, kind: 'in' | 'out', predicted: number, actual: number): VarianceLine {
  const centavos = toCentavos(actual) - toCentavos(predicted);
  const size = formatMoney(Math.abs(centavos) / 100);
  return {
    label,
    kind,
    predicted,
    actual,
    difference: centavos / 100,
    effect: effectOf(centavos, kind),
    words: centavos === 0 ? 'As quoted' : `${size} ${centavos > 0 ? 'more' : 'less'} than quoted`,
  };
}

/** Every line of the two figures that differs, revenue first, then each cost, then the totals' story. */
function differingLines(quoted: CalculationResult, real: CalculationResult): VarianceLine[] {
  const lines = [
    compare('Revenue', 'in', quoted.grossRevenue, real.grossRevenue),
    ...PARTS.map(({ field, label, kind }) => compare(label, kind, quoted.breakdown[field], real.breakdown[field])),
    compare('Total expenses', 'out', quoted.totalExpenses, real.totalExpenses),
  ];
  return lines.filter((line) => line.effect !== 'same');
}

/**
 * The variance of `job` from `quote`, or null when the Job has no Quote or the
 * Quote given is not the one it came from.
 */
export function jobVariance(job: Job, quote: Quote | null | undefined): JobVariance | null {
  if (!job.quoteId || !quote || quote.id !== job.quoteId) return null;
  const net = compare('Net profit', 'in', quote.figures.netProfit, job.figures.netProfit);
  const size = formatMoney(Math.abs(net.difference));
  return {
    quoteId: quote.id,
    quoteName: quote.name,
    predicted: quote.figures.netProfit,
    actual: job.figures.netProfit,
    difference: net.difference,
    effect: net.effect,
    words: net.effect === 'same' ? 'Exactly as quoted' : `${size} ${net.effect} than quoted`,
    lines: differingLines(quote.figures, job.figures),
  };
}

/** Each Job's variance, by Job id, for the Jobs that came from one of `quotes`. */
export function variancesByJob(jobs: readonly Job[], quotes: readonly Quote[]): Map<string, JobVariance> {
  const byId = new Map(quotes.map((quote) => [quote.id, quote]));
  const variances = new Map<string, JobVariance>();
  for (const job of jobs) {
    const variance = job.quoteId ? jobVariance(job, byId.get(job.quoteId)) : null;
    if (variance) variances.set(job.id, variance);
  }
  return variances;
}

/** What a Job from a Quote shows when its Quote couldn't be read, instead of looking like a Job with no Quote. */
export const QUOTE_NOT_AVAILABLE = 'Quote not available';
export const QUOTE_NOT_AVAILABLE_TEXT =
  "This Job came from a Quote, but that Quote couldn't be read just now, so there's no comparison to show.";

/**
 * The ids of Jobs that name a Quote missing from `quotes`. The database keeps
 * that Quote (0003's FK), so this only happens if its row couldn't be read;
 * those Jobs say so rather than look like Jobs with no Quote.
 */
export function jobsMissingQuote(jobs: readonly Job[], quotes: readonly Quote[]): Set<string> {
  const ids = new Set(quotes.map((quote) => quote.id));
  return new Set(jobs.filter((job) => job.quoteId !== null && !ids.has(job.quoteId)).map((job) => job.id));
}

/** The style for an effect: `--profit` when it helped, `--loss` when it hurt. */
export const effectClass = (effect: Effect) =>
  effect === 'better' ? 'is-profit' : effect === 'worse' ? 'is-loss' : 'is-same';
