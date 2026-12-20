/**
 * The Ledger's rules (CONTEXT.md § Ledger, issue #18), kept React-free so
 * they are tested without rendering: Jobs grouped by the month they happened
 * in, each month's net profit summed across Modes, the lines of one Job's
 * breakdown, and the words for when the list can't load. Data access is
 * src/lib/repository.ts.
 */

import { sumLineItems, type LineItem } from './calculate';
import type { IsoDate, Job, RepositoryError } from './repository';

export interface LedgerMonth {
  /** `YYYY-MM`, from the Job's own date, never the day it was logged. */
  key: string;
  /** e.g. `December 2026`. */
  label: string;
  /** The sum of the month's Jobs' net profit, every Mode included. */
  netProfit: number;
  /** Newest first. */
  jobs: Job[];
}

/** Money is summed in whole centavos, so a month never shows 0.30000000000000004. */
const toCentavos = (value: number) => Math.round(value * 100);

const newestFirst = (a: Job, b: Job) =>
  b.jobDate.localeCompare(a.jobDate) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

/**
 * Groups Jobs by the month of their date, newest month first, newest Job
 * first within a month. A month's total works across Modes because every Job
 * resolves to the same four figures (CONTEXT.md § Job).
 */
export function groupJobsByMonth(jobs: readonly Job[]): LedgerMonth[] {
  const months: LedgerMonth[] = [];
  const centavos = new Map<string, number>();
  for (const job of [...jobs].sort(newestFirst)) {
    const key = job.jobDate.slice(0, 7);
    let month = months.at(-1);
    if (month?.key !== key) {
      month = { key, label: formatMonth(key), netProfit: 0, jobs: [] };
      months.push(month);
    }
    month.jobs.push(job);
    centavos.set(key, (centavos.get(key) ?? 0) + toCentavos(job.figures.netProfit));
  }
  for (const month of months) month.netProfit = (centavos.get(month.key) ?? 0) / 100;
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

export const formatMoney = (value: number) =>
  `₱${value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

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

/** What to say when the Jobs can't load. Offline is said plainly (ADR-0003). */
export function jobsErrorText(error: RepositoryError): string {
  switch (error.kind) {
    case 'unreachable':
      return 'The Ledger needs an internet connection to show your Jobs. Connect to mobile data or Wi-Fi, then try again.';
    case 'signed-out':
      return 'Your sign-in has run out. Sign in again on the Account tab to see your Jobs.';
    default:
      return "Your Jobs couldn't be loaded. Please try again.";
  }
}
