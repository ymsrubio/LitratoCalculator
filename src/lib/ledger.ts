/**
 * The Ledger's rules (CONTEXT.md § Ledger, issues #18 and #30), kept React-free
 * so they are tested without rendering: Jobs and Business Costs grouped by the
 * month of their own date, each month's profit (its Jobs' net profit, across
 * Modes, minus its Business Costs), the lines of one Job's breakdown, and the
 * words for when the list can't load. Data access is src/lib/repository.ts.
 */

import { sumLineItems, type LineItem } from './calculate';
import type { BusinessCost, IsoDate, Job, RepositoryError } from './repository';

/** One line of the Ledger: a Job, or a Business Cost, which is never a Job's expense. */
export type LedgerEntry =
  | { kind: 'job'; date: IsoDate; job: Job }
  | { kind: 'business-cost'; date: IsoDate; cost: BusinessCost };

export interface LedgerMonth {
  /** `YYYY-MM`, from each entry's own date, never the day it was logged. */
  key: string;
  /** e.g. `December 2026`. */
  label: string;
  /** The sum of the month's Jobs' net profit, every Mode included. */
  jobsProfit: number;
  /** The sum of the month's Business Costs. */
  businessCosts: number;
  /** The month's profit: `jobsProfit - businessCosts`. */
  netProfit: number;
  /** The month's Jobs, newest first. */
  jobs: Job[];
  /** Jobs and Business Costs together, newest first. */
  entries: LedgerEntry[];
}

/** Money is summed in whole centavos, so a month never shows 0.30000000000000004. */
const toCentavos = (value: number) => Math.round(value * 100);

const createdAtOf = (entry: LedgerEntry) => (entry.kind === 'job' ? entry.job : entry.cost).createdAt;
const idOf = (entry: LedgerEntry) => (entry.kind === 'job' ? entry.job : entry.cost).id;

const newestFirst = (a: LedgerEntry, b: LedgerEntry) =>
  b.date.localeCompare(a.date) || createdAtOf(b).localeCompare(createdAtOf(a)) || idOf(b).localeCompare(idOf(a));

/**
 * Groups Jobs and Business Costs by the month of their own date (a Job's
 * `jobDate`, a Business Cost's `paidOn`), newest month first and newest entry
 * first within a month. Dates are compared as `YYYY-MM-DD` text, so no time
 * zone can move an entry into another month. A month's profit is its Jobs'
 * net profit minus its Business Costs, summed in centavos; a month with only
 * Business Costs is a loss, not missing. Totals work across Modes because
 * every Job resolves to the same four figures (CONTEXT.md § Job).
 */
export function groupLedgerByMonth(jobs: readonly Job[], costs: readonly BusinessCost[] = []): LedgerMonth[] {
  const entries: LedgerEntry[] = [
    ...jobs.map((job): LedgerEntry => ({ kind: 'job', date: job.jobDate, job })),
    ...costs.map((cost): LedgerEntry => ({ kind: 'business-cost', date: cost.paidOn, cost })),
  ].sort(newestFirst);
  const months: LedgerMonth[] = [];
  const jobCentavos = new Map<string, number>();
  const costCentavos = new Map<string, number>();
  const add = (totals: Map<string, number>, key: string, value: number) =>
    totals.set(key, (totals.get(key) ?? 0) + toCentavos(value));
  for (const entry of entries) {
    const key = entry.date.slice(0, 7);
    let month = months.at(-1);
    if (month?.key !== key) {
      month = { key, label: formatMonth(key), jobsProfit: 0, businessCosts: 0, netProfit: 0, jobs: [], entries: [] };
      months.push(month);
    }
    month.entries.push(entry);
    if (entry.kind === 'job') {
      month.jobs.push(entry.job);
      add(jobCentavos, key, entry.job.figures.netProfit);
    } else {
      add(costCentavos, key, entry.cost.amount);
    }
  }
  for (const month of months) {
    const jobsTotal = jobCentavos.get(month.key) ?? 0;
    const costsTotal = costCentavos.get(month.key) ?? 0;
    month.jobsProfit = jobsTotal / 100;
    month.businessCosts = costsTotal / 100;
    month.netProfit = (jobsTotal - costsTotal) / 100;
  }
  return months;
}

/** `2026-12` → `December 2026`, the same in every time zone. */
export function formatMonth(key: string): string {
  return new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  });
}

/** `2026-12-19` → `Sat, Dec 19`, the same calendar day in every time zone. */
export function formatJobDate(date: IsoDate): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Whole pesos show no decimals; any centavos show both digits: `₱2,500`, `₱7,499.50`. */
/**
 * Money on the Ledger. A loss reads `−₱1,250`, with a true minus sign before
 * the peso sign, the same way a Business Cost is written, never `₱-1,250`.
 */
export const formatMoney = (value: number) => {
  const centavos = Math.round(value * 100) % 100 !== 0;
  const text = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: centavos ? 2 : 0, maximumFractionDigits: 2 });
  return `${value < 0 && text !== '0' ? '−' : ''}₱${text}`;
};

export const profitClass = (value: number) => (value < 0 ? 'is-loss' : 'is-profit');

export interface BreakdownLine {
  label: string;
  amount: number;
  /** How the amount came about, e.g. `150 copies × ₱150`. */
  detail?: string;
}

export interface JobBreakdown {
  revenue: BreakdownLine[];
  expenses: BreakdownLine[];
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A custom row, left out when it came to nothing. */
function rowLines(items: readonly LineItem[]): BreakdownLine[] {
  return items
    .map((item) => ({
      label: item.name,
      amount: sumLineItems([item]),
      detail: item.type === 'unit' ? `${item.unitCount.toLocaleString('en-US')} × ${formatMoney(item.unitPrice)}` : undefined,
    }))
    .filter((line) => line.amount !== 0);
}

/**
 * The lines of one Job's breakdown, for its own Mode. Every total is the
 * stored figure, so a later formula change never rewrites a past Job; the
 * details show the inputs that produced it.
 */
export function jobBreakdown(job: Job): JobBreakdown {
  const { inputs, figures } = job;
  const { breakdown } = figures;
  const staff: BreakdownLine = {
    label: 'Staff',
    amount: breakdown.staffCost,
    detail: `${count(inputs.employeeCount, 'person', 'people')} × ${formatMoney(inputs.employeeCost)}`,
  };
  const travel: BreakdownLine = { label: 'Gas & travel', amount: breakdown.transportCost };
  const misc = rowLines(inputs.miscFees);

  if (inputs.mode === 'package') {
    return {
      revenue: [{ label: 'Package price', amount: figures.grossRevenue }],
      expenses: [
        {
          label: 'Prints',
          amount: breakdown.printsCost,
          detail: `${count(inputs.printQty, 'print', 'prints')} × ${formatMoney(inputs.printCost)}`,
        },
        staff,
        travel,
        ...misc,
      ],
    };
  }

  const revenue: BreakdownLine[] = [
    {
      label: 'Photo sales',
      amount: breakdown.photoSales,
      detail: `${count(inputs.printsSoldQty, 'copy', 'copies')} × ${formatMoney(inputs.sellingPricePerPrint)}`,
    },
    ...rowLines(inputs.revenueItems),
  ];
  const prints: BreakdownLine = {
    label: 'Prints',
    amount: breakdown.printsCost,
    detail: `${count(inputs.printsSoldQty, 'print', 'prints')} × ${formatMoney(inputs.printCost)}`,
  };
  if (inputs.mode === 'retail') {
    return {
      revenue,
      expenses: [{ label: 'Space rental', amount: breakdown.spaceRentalCost }, prints, staff, travel, ...misc],
    };
  }
  return {
    revenue,
    expenses: [
      { label: 'Organizer cut', amount: breakdown.organizerCut, detail: `${inputs.commissionRate}% of revenue` },
      prints,
      staff,
      travel,
      ...misc,
    ],
  };
}

/** What to say when the Ledger can't load. Offline is said plainly (ADR-0003). */
export function ledgerErrorText(error: RepositoryError): string {
  switch (error.kind) {
    case 'unreachable':
      return 'The Ledger needs an internet connection to show your Jobs and Business Costs. Connect to mobile data or Wi-Fi, then try again.';
    case 'signed-out':
      return 'Your sign-in has run out. Sign in again on the Account tab to see your Ledger.';
    default:
      return "Your Ledger couldn't be loaded. Please try again.";
  }
}
