import { useState, useRef, useEffect, useMemo, useImperativeHandle, type Ref } from 'react';
import { toBlob } from 'html-to-image';
import {
  Copy,
  RefreshCw,
  Plus,
  Trash2,
  Share2
} from 'lucide-react';

import { calculate, type CalculationInputs, type LineItem, type Mode } from '../lib/calculate';
import { clearState, defaultState, loadState, saveState } from '../lib/persistence';
import type { Quotes } from '../hooks/useQuotes';
import SaveSheet from './SaveSheet';
import { QUOTE_EDIT_COPY, QUOTE_SAVE_COPY, quoteEditBanner } from '../lib/quotes';
import { JOB_EDIT_COPY, JOB_ENTRY_BANNER, JOB_SAVE_COPY, jobEditBanner, jobFromQuoteBanner, localToday } from '../lib/jobs';
import { clearJobSource, saveJobSource } from '../lib/job-source';
import { clearJobEntryBefore, loadJobEntryBefore, saveJobEntryBefore } from '../lib/job-entry';
import { clearQuoteEdit, loadQuoteEdit, saveQuoteEdit, type QuoteRef } from '../lib/quote-edit';
import { clearJobEdit, loadJobEdit, saveJobEdit, type JobRef } from '../lib/job-edit';

/**
 * How long typing has to pause before the calculation is written to storage.
 * Long enough that a burst of keystrokes costs one write, short enough that a
 * user who stops and closes the tab still keeps their numbers.
 */
const SAVE_DEBOUNCE_MS = 400;

// Misc Fee and Revenue rows are the same shape; the names distinguish intent.
export type CustomMiscFee = LineItem;
export type CustomRevenueItem = LineItem;

/**
 * The Calculator: the signed-out, no-account surface (CONTEXT.md § Calculator).
 * Rendered by App.tsx and kept mounted at all times (never unmounted while
 * navigating to Ledger or Account) so its in-progress values survive a trip
 * to another destination and back, per issue #14 — persisting them across
 * page reloads is a separate ticket (#12).
 *
 * When Quotes can work (`quotes` is not null), the actions bar also offers
 * Save as Quote (issue #17); otherwise the Calculator is exactly as it was.
 *
 * In Job-entry state (`jobEntry`, opened by "Log a Job" on the Ledger, issue
 * #28) the same screen and arithmetic record a Job instead: a banner says so,
 * and Save Job takes Save as Quote's place. The numbers from before Job entry
 * are kept (src/lib/job-entry.ts) and put back, on screen and in autosave,
 * when Cancel or a saved Job leaves it.
 *
 * A Quote opened from Upcoming (`quoteEdit`, issue #27) works the same way:
 * its numbers replace the ones on screen, which are kept (src/lib/quote-edit.ts)
 * and put back when Cancel or Save changes ends editing. Save changes updates
 * that Quote rather than saving a new one.
 *
 * A Job opened from the Ledger (`jobEdit`, issue #19) is the same again, kept
 * in src/lib/job-edit.ts: its numbers and Mode come back, and Save changes
 * corrects that Job, never logging a second one.
 */
interface CalculatorProps {
  quotes: Quotes | null;
  jobEntry: boolean;
  onLeaveJobEntry: () => void;
  /** In Job entry, the Quote the Job is being logged from (issue #29), or null. */
  jobSource: QuoteRef | null;
  /** The Quote open from Upcoming (issue #27), or null. Never set together with jobEntry. */
  quoteEdit: QuoteRef | null;
  onLeaveQuoteEdit: () => void;
  /** The Job open from the Ledger (issue #19), or null. Never set with another task. */
  jobEdit: JobRef | null;
  onLeaveJobEdit: () => void;
  /** How the App loads a Quote's numbers: from the tap, not from an effect. */
  ref?: Ref<CalculatorHandle>;
}

export interface CalculatorHandle {
  /** Keeps the numbers on screen, then shows the Quote's. */
  openQuote(quote: QuoteRef, inputs: CalculationInputs): void;
  /** Starts Job entry from a Quote: keeps the numbers on screen, then loads the Quote's (issue #29). */
  startJobFrom(quote: QuoteRef, inputs: CalculationInputs): void;
  /** Keeps the numbers on screen, then shows the Job's, in its own Mode (issue #19). */
  openJob(job: JobRef, inputs: CalculationInputs): void;
}

function Calculator({
  quotes,
  jobEntry,
  onLeaveJobEntry,
  jobSource,
  quoteEdit,
  onLeaveQuoteEdit,
  jobEdit,
  onLeaveJobEdit,
  ref,
}: CalculatorProps) {
  const appCardRef = useRef<HTMLDivElement>(null);

  // Fixed currency symbol (Philippine Peso only)
  const currency = '₱';

  // The calculation the user left behind, or the shipped defaults when there is
  // nothing stored or storage is unavailable. Read once, lazily, so the first
  // paint already shows the restored numbers and no reload is ever needed.
  const [restored] = useState(loadState);

  // Active mode switcher tab
  const [activeTab, setActiveTab] = useState<Mode>(restored.mode);

  // Mode 1 (Package Rental) Input states
  const [rentalPrice, setRentalPrice] = useState<number>(restored.rentalPrice);

  // Mode 2 (Retail Booth / Copies) Input states
  const [sellingPricePerPrint, setSellingPricePerPrint] = useState<number>(restored.sellingPricePerPrint);
  const [printsSoldQty, setPrintsSoldQty] = useState<number>(restored.printsSoldQty);
  const [spaceRentalCost, setSpaceRentalCost] = useState<number>(restored.spaceRentalCost);

  // Mode 3 (Percentage Cut) Input states
  const [commissionRate, setCommissionRate] = useState<number>(restored.commissionRate); // e.g. 20% cut to the organizer

  // Shared / Operational factor states
  const [printCost, setPrintCost] = useState<number>(restored.printCost);
  const [printQty, setPrintQty] = useState<number>(restored.printQty);
  const [employeeCost, setEmployeeCost] = useState<number>(restored.employeeCost);
  const [employeeCount, setEmployeeCount] = useState<number>(restored.employeeCount);
  const [transportCost, setTransportCost] = useState<number>(restored.transportCost);

  // Custom Misc Fees dynamic state (with default Food & Magnet Cost rows)
  const [customMiscFees, setCustomMiscFees] = useState<CustomMiscFee[]>(restored.miscFees);
  const [isAddingMiscFee, setIsAddingMiscFee] = useState<boolean>(false);
  const [newFeeName, setNewFeeName] = useState<string>('');
  const [newFeeType, setNewFeeType] = useState<'flat' | 'unit'>('flat');
  const [newFeeAmount, setNewFeeAmount] = useState<number>(0);
  const [newFeeUnitCount, setNewFeeUnitCount] = useState<number>(1);
  const [newFeeUnitPrice, setNewFeeUnitPrice] = useState<number>(0);

  // Custom Revenue Items dynamic state (with default Magnet Add-ons @ ₱50)
  const [customRevenueItems, setCustomRevenueItems] = useState<CustomRevenueItem[]>(restored.revenueItems);
  const [isAddingRevenueItem, setIsAddingRevenueItem] = useState<boolean>(false);
  const [newRevName, setNewRevName] = useState<string>('');
  const [newRevType, setNewRevType] = useState<'flat' | 'unit'>('unit');
  const [newRevAmount, setNewRevAmount] = useState<number>(0);
  const [newRevUnitCount, setNewRevUnitCount] = useState<number>(1);
  const [newRevUnitPrice, setNewRevUnitPrice] = useState<number>(50);

  // Toast state
  const [toastMessage, setToastMessage] = useState<string>('');
  const [showToast, setShowToast] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Trigger temporary toast
  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setShowToast(true);
    setTimeout(() => {
      setShowToast(false);
    }, 2500);
  };

  // Add custom misc fee item
  const handleAddCustomMiscFee = () => {
    const name = newFeeName.trim() || 'Misc Item';
    const newItem: CustomMiscFee = {
      id: Date.now().toString(),
      name,
      type: newFeeType,
      amount: newFeeAmount,
      unitCount: newFeeUnitCount,
      unitPrice: newFeeUnitPrice
    };
    setCustomMiscFees([...customMiscFees, newItem]);
    setNewFeeName('');
    setNewFeeAmount(0);
    setNewFeeUnitCount(1);
    setNewFeeUnitPrice(0);
    setIsAddingMiscFee(false);
    triggerToast(`Added misc fee: ${name}`);
  };

  // Remove custom misc fee item
  const handleRemoveCustomMiscFee = (id: string) => {
    const target = customMiscFees.find(f => f.id === id);
    setCustomMiscFees(customMiscFees.filter(f => f.id !== id));
    triggerToast(`Removed: ${target?.name || 'fee item'}`);
  };

  // Update inline custom misc fee item
  const handleUpdateCustomMiscFee = (id: string, field: keyof CustomMiscFee, value: any) => {
    setCustomMiscFees(customMiscFees.map(item => {
      if (item.id === id) {
        return { ...item, [field]: value };
      }
      return item;
    }));
  };

  // Add custom revenue product item
  const handleAddCustomRevenueItem = () => {
    const name = newRevName.trim() || 'Add-on Product';
    const newItem: CustomRevenueItem = {
      id: Date.now().toString(),
      name,
      type: newRevType,
      amount: newRevAmount,
      unitCount: newRevUnitCount,
      unitPrice: newRevUnitPrice
    };
    setCustomRevenueItems([...customRevenueItems, newItem]);
    setNewRevName('');
    setNewRevAmount(0);
    setNewRevUnitCount(1);
    setNewRevUnitPrice(50);
    setIsAddingRevenueItem(false);
    triggerToast(`Added product: ${name}`);
  };

  // Remove custom revenue product item
  const handleRemoveCustomRevenueItem = (id: string) => {
    const target = customRevenueItems.find(r => r.id === id);
    setCustomRevenueItems(customRevenueItems.filter(r => r.id !== id));
    triggerToast(`Removed: ${target?.name || 'product'}`);
  };

  // Update inline custom revenue product item
  const handleUpdateCustomRevenueItem = (id: string, field: keyof CustomRevenueItem, value: any) => {
    setCustomRevenueItems(customRevenueItems.map(item => {
      if (item.id === id) {
        return { ...item, [field]: value };
      }
      return item;
    }));
  };

  // The whole calculation in one object: what the arithmetic reads, and exactly
  // what gets persisted. Keeping it as a single value means the two can never
  // drift apart as fields are added.
  // Memoised so the autosave effect below reschedules on a real edit rather than
  // on every render — a toast appearing must not restart the debounce.
  const inputs: CalculationInputs = useMemo(
    () => ({
      mode: activeTab,
      rentalPrice,
      sellingPricePerPrint,
      printsSoldQty,
      spaceRentalCost,
      commissionRate,
      printCost,
      printQty,
      employeeCost,
      employeeCount,
      transportCost,
      miscFees: customMiscFees,
      revenueItems: customRevenueItems
    }),
    [
      activeTab,
      rentalPrice,
      sellingPricePerPrint,
      printsSoldQty,
      spaceRentalCost,
      commissionRate,
      printCost,
      printQty,
      employeeCost,
      employeeCount,
      transportCost,
      customMiscFees,
      customRevenueItems
    ]
  );

  // All profit arithmetic lives in src/lib/calculate.ts so it can be tested
  // without rendering. This computes the active Mode only.
  const result = calculate(inputs);

  // Autosave, debounced: every edit reschedules the write rather than performing
  // one, so a burst of typing costs a single serialisation. The cleanup cancelling
  // the pending timer is what makes that debounce work. A failed write is silent
  // on purpose — storage being blocked or full should cost the user nothing.
  useEffect(() => {
    const timer = setTimeout(() => {
      saveState(inputs);
    }, SAVE_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [inputs]);

  // That same cleanup is wrong on the way out: cancelling the pending write
  // means a tab closed within SAVE_DEBOUNCE_MS of the last keystroke takes those
  // numbers with it, which is exactly the "close the tab" case autosave exists
  // for. Holding the latest inputs in a ref lets the unload path write them
  // immediately, without the debounce having to fire first.
  const latestInputs = useRef(inputs);
  useEffect(() => {
    latestInputs.current = inputs;
  }, [inputs]);

  // Job entry edits these same numbers, so the calculation from before it is
  // kept, and put back when Job entry ends. A copy left by a page reload in
  // Job entry (signing in with Google) is picked up on the first render.
  const [storedBefore] = useState(loadJobEntryBefore);
  const beforeJobEntry = useRef<CalculationInputs | null>(storedBefore);
  useEffect(() => {
    if (jobEntry && quotes && beforeJobEntry.current === null) {
      beforeJobEntry.current = latestInputs.current;
      saveJobEntryBefore(latestInputs.current);
    }
  }, [jobEntry, quotes]);

  const applyInputs = (next: CalculationInputs) => {
    setActiveTab(next.mode);
    setRentalPrice(next.rentalPrice);
    setSellingPricePerPrint(next.sellingPricePerPrint);
    setPrintsSoldQty(next.printsSoldQty);
    setSpaceRentalCost(next.spaceRentalCost);
    setCommissionRate(next.commissionRate);
    setPrintCost(next.printCost);
    setPrintQty(next.printQty);
    setEmployeeCost(next.employeeCost);
    setEmployeeCount(next.employeeCount);
    setTransportCost(next.transportCost);
    setCustomMiscFees(next.miscFees);
    setCustomRevenueItems(next.revenueItems);
    setIsAddingMiscFee(false);
    setIsAddingRevenueItem(false);
  };

  /** Ends Job entry, by Cancel or a saved Job, and brings back the earlier numbers. */
  const leaveJobEntry = () => {
    const before = beforeJobEntry.current;
    beforeJobEntry.current = null;
    clearJobEntryBefore();
    clearJobSource();
    if (before) {
      applyInputs(before);
      // Written now rather than on the debounce, so the Job's numbers can't be
      // what autosave keeps if the tab closes straight away.
      saveState(before);
    }
    onLeaveJobEntry();
  };

  // Opening a Quote replaces these numbers with the Quote's, so the ones on
  // screen are kept first and put back when editing ends. A copy left by a
  // reload while editing is picked up on the first render, and then the
  // numbers on screen (from autosave) are already the edited ones.
  const [storedEdit] = useState(loadQuoteEdit);
  const beforeQuoteEdit = useRef<CalculationInputs | null>(storedEdit?.before ?? null);
  const [storedJobEdit] = useState(loadJobEdit);
  const beforeJobEdit = useRef<CalculationInputs | null>(storedJobEdit?.before ?? null);
  useImperativeHandle(ref, () => ({
    openQuote(quote: QuoteRef, quoteInputs: CalculationInputs) {
      // Only the first open keeps a copy: the App never opens a second Quote
      // over one being edited, and if it did, the earlier numbers must win.
      beforeQuoteEdit.current ??= latestInputs.current;
      saveQuoteEdit({ quote, before: beforeQuoteEdit.current });
      applyInputs(quoteInputs);
    },
    startJobFrom(quote: QuoteRef, quoteInputs: CalculationInputs) {
      // The same copy Job entry keeps, taken before the Quote's numbers land.
      beforeJobEntry.current ??= latestInputs.current;
      saveJobEntryBefore(beforeJobEntry.current);
      saveJobSource(quote);
      applyInputs(quoteInputs);
    },
    openJob(job: JobRef, jobInputs: CalculationInputs) {
      beforeJobEdit.current ??= latestInputs.current;
      saveJobEdit({ job, before: beforeJobEdit.current });
      applyInputs(jobInputs);
    },
  }));

  const editBanner = quoteEdit
    ? quoteEditBanner(quoteEdit.name, quoteEdit.eventDate)
    : jobEdit
      ? jobEditBanner(jobEdit.name, jobEdit.jobDate)
      : null;
  const jobBanner = jobSource ? jobFromQuoteBanner(jobSource.name, jobSource.eventDate) : JOB_ENTRY_BANNER;

  /** Ends Quote editing, by Cancel or saved changes, and brings back the earlier numbers. */
  const leaveQuoteEdit = () => {
    const before = beforeQuoteEdit.current;
    beforeQuoteEdit.current = null;
    clearQuoteEdit();
    if (before) {
      applyInputs(before);
      saveState(before);
    }
    onLeaveQuoteEdit();
  };

  /** Ends Job editing, by Cancel or saved changes, and brings back the earlier numbers. */
  const leaveJobEdit = () => {
    const before = beforeJobEdit.current;
    beforeJobEdit.current = null;
    clearJobEdit();
    if (before) {
      applyInputs(before);
      saveState(before);
    }
    onLeaveJobEdit();
  };

  /** A record of what happened (a Job being logged or corrected), not a prediction. */
  const recordingJob = quotes !== null && (jobEntry || jobEdit !== null);

  useEffect(() => {
    const flush = () => {
      saveState(latestInputs.current);
    };
    // `pagehide` is the event that still fires when a tab is closed or frozen
    // into the back/forward cache, including on mobile Safari where `unload`
    // does not. `visibilitychange` covers the app merely being backgrounded,
    // which on a phone is how most sessions actually end.
    const flushIfHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };

    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flushIfHidden);

    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flushIfHidden);
    };
  }, []);

  const { photoSales, printsCost, staffCost, organizerCut, totalMiscCost, totalCustomRevenue } =
    result.breakdown;
  const breakEvenCopies = result.breakEvenCopies ?? 0;

  // Active dashboard metrics
  const currentRevenue = result.grossRevenue;
  const currentExpenses = result.totalExpenses;
  const currentNetProfit = result.netProfit;
  const currentProfitMargin = result.profitMargin;

  // Format currency helper
  const formatVal = (val: number) => {
    return `${currency}${val.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  };

  // Format revenue breakdown text for clipboard report
  const getRevenueBreakdownText = (basePhotoSales: number) => {
    let text = `💵 Photo Sales (${printsSoldQty} copies @ ${formatVal(sellingPricePerPrint)}): ${formatVal(basePhotoSales)}`;
    if (customRevenueItems.length > 0) {
      customRevenueItems.forEach(item => {
        const itemTotal = item.type === 'flat' ? item.amount : item.unitCount * item.unitPrice;
        if (itemTotal > 0 || item.unitCount > 0) {
          if (item.type === 'flat') {
            text += `\n• ${item.name} (Flat Add-on): ${formatVal(item.amount)}`;
          } else {
            text += `\n• ${item.name} (${item.unitCount} pcs @ ${formatVal(item.unitPrice)}): ${formatVal(itemTotal)}`;
          }
        }
      });
      if (totalCustomRevenue > 0) {
        text += `\n💰 TOTAL REVENUE: ${formatVal(basePhotoSales + totalCustomRevenue)}`;
      }
    }
    return text;
  };

  // Format misc breakdown text for clipboard report
  const getMiscBreakdownText = () => {
    if (customMiscFees.length === 0) {
      return `• Misc Expenses: ${formatVal(0)}`;
    }
    let text = `• MISC EXPENSES BREAKDOWN:`;
    customMiscFees.forEach(fee => {
      const itemTotal = fee.type === 'flat' ? fee.amount : fee.unitCount * fee.unitPrice;
      if (itemTotal > 0 || fee.unitCount > 0) {
        if (fee.type === 'flat') {
          text += `\n   • ${fee.name} (Flat): ${formatVal(fee.amount)}`;
        } else {
          text += `\n   • ${fee.name} (${fee.unitCount} pcs @ ${formatVal(fee.unitPrice)}): ${formatVal(itemTotal)}`;
        }
      }
    });
    text += `\n• TOTAL MISC EXPENSES: ${formatVal(totalMiscCost)}`;
    return text;
  };

  // Copy report
  const copyReportToClipboard = () => {
    let reportText = '';
    const miscText = getMiscBreakdownText();

    if (activeTab === 'package') {
      reportText = `📸 --- LITRATO PACKAGE RENTAL REPORT ---
💵 Package Price (Revenue): ${formatVal(rentalPrice)}

💸 EXPENSES BREAKDOWN:
• Photo Prints (${printQty} pcs @ ${formatVal(printCost)}): ${formatVal(printsCost)}
• Staff / Assistants (${employeeCount} people @ ${formatVal(employeeCost)}): ${formatVal(staffCost)}
• Gas & Travel: ${formatVal(transportCost)}
${miscText}

📊 TOTAL EXPENSES: ${formatVal(currentExpenses)}
💰 YOUR TAKE-HOME PROFIT: ${formatVal(currentNetProfit)}
📈 PROFIT MARGIN: ${currentProfitMargin.toFixed(1)}%
--------------------------------------`;
    } else if (activeTab === 'retail') {
      reportText = `🏪 --- LITRATO RETAIL BOOTH REPORT ---
${getRevenueBreakdownText(photoSales)}

💸 EXPENSES BREAKDOWN:
• Space / Booth Rental: ${formatVal(spaceRentalCost)}
• Print Production (${printsSoldQty} copies @ ${formatVal(printCost)}): ${formatVal(printsCost)}
• Staff / Assistants (${employeeCount} people @ ${formatVal(employeeCost)}): ${formatVal(staffCost)}
• Gas & Travel: ${formatVal(transportCost)}
${miscText}

📊 TOTAL EXPENSES: ${formatVal(currentExpenses)}
🎯 BREAK-EVEN POINT: ${breakEvenCopies} copies sold
💰 YOUR TAKE-HOME PROFIT: ${formatVal(currentNetProfit)}
📈 PROFIT MARGIN: ${currentProfitMargin.toFixed(1)}%
--------------------------------------`;
    } else {
      reportText = `✂️ --- LITRATO PERCENTAGE CUT REPORT ---
${getRevenueBreakdownText(photoSales)}

💸 EXPENSES BREAKDOWN:
• Organizer Cut (${commissionRate}%): ${formatVal(organizerCut)}
• Print Production (${printsSoldQty} copies @ ${formatVal(printCost)}): ${formatVal(printsCost)}
• Staff / Assistants (${employeeCount} people @ ${formatVal(employeeCost)}): ${formatVal(staffCost)}
• Gas & Travel: ${formatVal(transportCost)}
${miscText}

📊 TOTAL EXPENSES: ${formatVal(currentExpenses)}
💰 YOUR TAKE-HOME PROFIT: ${formatVal(currentNetProfit)}
📈 PROFIT MARGIN: ${currentProfitMargin.toFixed(1)}%
--------------------------------------`;
    }

    navigator.clipboard.writeText(reportText).then(() => {
      triggerToast('Summary copied! Ready to send in SMS/Viber.');
    }).catch(() => {
      triggerToast('Could not copy. Please copy manually.');
    });
  };

  // Export full-length graphic image card / Mobile Share PNG
  const handleExportImage = async () => {
    if (!appCardRef.current) return;
    triggerToast('Generating full report image...');
    setIsExporting(true);
    document.body.classList.add('is-exporting-active');

    // Wait for DOM to expand to full height unclipped mode across mobile browsers
    await new Promise((resolve) => setTimeout(resolve, 200));

    try {
      const node = appCardRef.current;
      const fullHeight = node.scrollHeight;
      const fullWidth = node.scrollWidth;

      // html-to-image passes this straight to canvas fillStyle and to a clone
      // serialized into a standalone SVG document, so a CSS var() string won't
      // resolve in either place — it has to be the token's actual computed value.
      const exportBackground = getComputedStyle(document.documentElement)
        .getPropertyValue('--surface')
        .trim();

      const blob = await toBlob(node, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: exportBackground,
        width: fullWidth,
        height: fullHeight,
        style: {
          height: `${fullHeight}px`,
          maxHeight: 'none',
          overflow: 'visible'
        }
      });

      setIsExporting(false);
      document.body.classList.remove('is-exporting-active');

      if (!blob) {
        throw new Error('Failed to generate image blob');
      }

      const fileName = `Litrato_Profit_Report_${activeTab}_${Date.now()}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'Litrato Profit Summary Report',
          text: `Litrato Studio Profit Report (${activeTab.toUpperCase()} mode)`,
          files: [file]
        });
        triggerToast('Shared full report image!');
      } else {
        const link = document.createElement('a');
        link.download = fileName;
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        triggerToast('Full image saved to downloads!');
      }
    } catch (err) {
      console.error('Export image error:', err);
      setIsExporting(false);
      document.body.classList.remove('is-exporting-active');
      triggerToast('Could not save image. Try taking a screenshot.');
    }
  };

  // Reset to defaults
  const handleReset = () => {
    // One source of truth for the shipped values, shared with what a first-time
    // visitor and a failed storage read both get.
    const defaults = defaultState();

    // Drop the persisted calculation along with the in-memory one. The record is
    // removed outright, so nothing stale can survive even if the next write is
    // refused; the autosave effect then mirrors the reset state back on its next
    // tick. Reset is per-Mode by design, so the Modes it does not touch keep
    // their values in storage exactly as they keep them on screen.
    clearState();

    setCustomMiscFees(defaults.miscFees);
    setIsAddingMiscFee(false);
    setNewFeeName('');
    setNewFeeAmount(0);
    setNewFeeUnitCount(1);
    setNewFeeUnitPrice(0);

    setCustomRevenueItems(defaults.revenueItems);
    setIsAddingRevenueItem(false);
    setNewRevName('');
    setNewRevAmount(0);
    setNewRevUnitCount(1);
    setNewRevUnitPrice(50);

    setPrintCost(defaults.printCost);
    setEmployeeCost(defaults.employeeCost);
    setEmployeeCount(defaults.employeeCount);
    setTransportCost(defaults.transportCost);

    if (activeTab === 'package') {
      setRentalPrice(defaults.rentalPrice);
      setPrintQty(defaults.printQty);
      triggerToast('Reset Package Rental defaults');
    } else if (activeTab === 'retail') {
      setSellingPricePerPrint(defaults.sellingPricePerPrint);
      setPrintsSoldQty(defaults.printsSoldQty);
      setSpaceRentalCost(defaults.spaceRentalCost);
      triggerToast('Reset Retail Booth defaults');
    } else {
      setSellingPricePerPrint(defaults.sellingPricePerPrint);
      setPrintsSoldQty(defaults.printsSoldQty);
      setCommissionRate(defaults.commissionRate);
      triggerToast('Reset Percentage Cut defaults');
    }
  };

  // Money figures render in --profit when positive and --loss when negative
  // (design.md: no third "warning" colour — that would be a third meaning for
  // the same signal, which is exactly the double-duty colour use this system removes).
  const getProfitClass = (val: number) => (val < 0 ? 'negative' : 'positive');

  // Render Revenue Section with dynamic custom add-on product rows
  const renderRevenueSection = () => {
    const photoSalesSubtotal = sellingPricePerPrint * printsSoldQty;

    return (
      <>
        <div className="section-divider">
          <span>💵 REVENUE & INCOME</span>
        </div>

        {/* Row 1: Photo Sales */}
        <div className="factor-row-dual revenue-row">
          <div className="dual-header">
            <span className="dual-title">1. Photo Sales</span>
            <span className="dual-badge">Sales: {formatVal(photoSalesSubtotal)}</span>
          </div>
          <div className="dual-controls-grid">
            <div className="dual-control-item">
              <span className="dual-control-label">Price / Copy</span>
              <div className="dual-stepper-box">
                <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setSellingPricePerPrint(Math.max(0, sellingPricePerPrint - 10))} title="Lower price">-</button>
                <div className="dual-input-span">
                  <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                  <input
                    type="number"
                    className="dual-input"
                    value={sellingPricePerPrint === 0 ? '' : sellingPricePerPrint}
                    onChange={(e) => setSellingPricePerPrint(Math.max(0, parseFloat(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
                <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setSellingPricePerPrint(sellingPricePerPrint + 10)} title="Higher price">+</button>
              </div>
            </div>
            <div className="dual-control-item">
              <span className="dual-control-label">Copies Sold</span>
              <div className="dual-stepper-box">
                <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setPrintsSoldQty(Math.max(0, printsSoldQty - 10))} title="Less copies">-</button>
                <div className="dual-input-span">
                  <input
                    type="number"
                    className="dual-input"
                    value={printsSoldQty === 0 ? '' : printsSoldQty}
                    onChange={(e) => setPrintsSoldQty(Math.max(0, parseInt(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
                <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setPrintsSoldQty(printsSoldQty + 10)} title="More copies">+</button>
              </div>
            </div>
          </div>
        </div>

        {/* Row 2: Add-on Products & Revenue */}
        <div className="misc-fees-container revenue-row" style={{ marginTop: '0' }}>
          <div className="misc-header">
            <span className="factor-title">2. Add-on Products</span>
            <span className="dual-badge" style={{ background: 'var(--profit-soft)', color: 'var(--profit)' }}>
              Add-ons: {formatVal(totalCustomRevenue)}
            </span>
          </div>

          {/* Custom revenue products list */}
          {customRevenueItems.length > 0 && (
            <div className="custom-misc-list">
              {customRevenueItems.map((item) => {
                const itemSubtotal = item.type === 'flat' ? item.amount : item.unitCount * item.unitPrice;
                return (
                  <div key={item.id} className="custom-misc-card">
                    <div className="custom-misc-top">
                      <div className="custom-misc-info">
                        <span className="custom-misc-name">{item.name}</span>
                        <span className="custom-misc-type-tag">
                          {item.type === 'flat' ? 'Flat Revenue' : `${item.unitCount} pcs × ${formatVal(item.unitPrice)}`}
                        </span>
                      </div>
                      <div className="custom-misc-right">
                        <span className="custom-misc-amount" style={{ color: 'var(--profit)' }}>{formatVal(itemSubtotal)}</span>
                        <button
                          type="button"
                          className="trash-btn"
                          style={{ color: 'var(--text-muted)' }}
                          onClick={() => handleRemoveCustomRevenueItem(item.id)}
                          title="Delete product"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    {/* Inline edit controls */}
                    <div className="custom-misc-edit-bar">
                      {item.type === 'flat' ? (
                        <div className="inline-edit-field">
                          <span className="inline-label">Amount:</span>
                          <div className="inline-input-box">
                            <span className="currency-symbol">{currency}</span>
                            <input
                              type="number"
                              className="dual-input"
                              style={{ width: '70px', textAlign: 'right' }}
                              value={item.amount === 0 ? '' : item.amount}
                              onChange={(e) => handleUpdateCustomRevenueItem(item.id, 'amount', Math.max(0, parseFloat(e.target.value) || 0))}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="inline-edit-dual">
                          <div className="inline-edit-field">
                            <span className="inline-label">Units Sold:</span>
                            <div className="dual-stepper-box">
                              <button
                                type="button"
                                className="stepper-btn-mini stepper-minus"
                                onClick={() => handleUpdateCustomRevenueItem(item.id, 'unitCount', Math.max(0, item.unitCount - 1))}
                                title="Decrease units"
                              >-</button>
                              <input
                                type="number"
                                className="dual-input"
                                style={{ width: '44px', textAlign: 'center' }}
                                value={item.unitCount}
                                onChange={(e) => handleUpdateCustomRevenueItem(item.id, 'unitCount', Math.max(0, parseInt(e.target.value) || 0))}
                              />
                              <button
                                type="button"
                                className="stepper-btn-mini stepper-plus"
                                onClick={() => handleUpdateCustomRevenueItem(item.id, 'unitCount', item.unitCount + 1)}
                                title="Increase units"
                              >+</button>
                            </div>
                          </div>
                          <div className="inline-edit-field">
                            <span className="inline-label">Price/Unit:</span>
                            <div className="inline-input-box">
                              <span className="currency-symbol">{currency}</span>
                              <input
                                type="number"
                                className="dual-input"
                                style={{ width: '65px', textAlign: 'right' }}
                                value={item.unitPrice === 0 ? '' : item.unitPrice}
                                onChange={(e) => handleUpdateCustomRevenueItem(item.id, 'unitPrice', Math.max(0, parseFloat(e.target.value) || 0))}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add Product Trigger Button / Inline Form */}
          {!isAddingRevenueItem ? (
            <button
              type="button"
              className="add-misc-trigger-btn"
              onClick={() => setIsAddingRevenueItem(true)}
            >
              <Plus size={16} />
              <span>Add Product / Revenue Item</span>
            </button>
          ) : (
            <div className="add-misc-form-box">
              <span className="form-box-title">🎁 Add New Product / Revenue Item</span>

              <div className="form-field-group">
                <label className="form-field-label">Product Name</label>
                <input
                  type="text"
                  className="form-text-input"
                  placeholder="e.g. Magnet Add-ons, Keychain, Frames..."
                  value={newRevName}
                  onChange={(e) => setNewRevName(e.target.value)}
                />
              </div>

              <div className="form-field-group">
                <label className="form-field-label">Revenue Type</label>
                <div className="type-toggle-grid">
                  <button
                    type="button"
                    className={`type-btn ${newRevType === 'unit' ? 'active' : ''}`}
                    onClick={() => setNewRevType('unit')}
                  >
                    📦 Units × Price (default ₱50)
                  </button>
                  <button
                    type="button"
                    className={`type-btn ${newRevType === 'flat' ? 'active' : ''}`}
                    onClick={() => setNewRevType('flat')}
                  >
                    💵 Flat Revenue
                  </button>
                </div>
              </div>

              {newRevType === 'flat' ? (
                <div className="form-field-group">
                  <label className="form-field-label">Revenue Amount ({currency})</label>
                  <div className="factor-input-wrapper">
                    <span className="currency-symbol">{currency}</span>
                    <input
                      type="number"
                      className="factor-input"
                      value={newRevAmount === 0 ? '' : newRevAmount}
                      onChange={(e) => setNewRevAmount(Math.max(0, parseFloat(e.target.value) || 0))}
                      placeholder="0"
                    />
                  </div>
                </div>
              ) : (
                <div className="form-dual-grid">
                  <div className="form-field-group">
                    <label className="form-field-label">Units Sold</label>
                    <input
                      type="number"
                      className="dual-input"
                      style={{ width: '100%', height: '44px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '0 8px', fontSize: '1rem' }}
                      value={newRevUnitCount === 0 ? '' : newRevUnitCount}
                      onChange={(e) => setNewRevUnitCount(Math.max(0, parseInt(e.target.value) || 0))}
                      placeholder="0"
                    />
                  </div>
                  <div className="form-field-group">
                    <label className="form-field-label">Price per Unit ({currency})</label>
                    <div className="factor-input-wrapper">
                      <span className="currency-symbol">{currency}</span>
                      <input
                        type="number"
                        className="factor-input"
                        value={newRevUnitPrice === 0 ? '' : newRevUnitPrice}
                        onChange={(e) => setNewRevUnitPrice(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="50"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="form-actions-row">
                <button
                  type="button"
                  className="form-btn-save"
                  onClick={handleAddCustomRevenueItem}
                >
                  Save Product Item
                </button>
                <button
                  type="button"
                  className="form-btn-cancel"
                  onClick={() => {
                    setIsAddingRevenueItem(false);
                    setNewRevName('');
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </>
    );
  };

  // Render Miscellaneous Fees Card with dynamic custom rows
  const renderMiscFeesSection = () => {
    return (
      <div className="misc-fees-container expense-row">
        <div className="misc-header">
          <span className="factor-title">5. Misc Fees</span>
          <span className="dual-badge">Total: {formatVal(totalMiscCost)}</span>
        </div>

        {/* Added custom misc fee items list */}
        {customMiscFees.length > 0 && (
          <div className="custom-misc-list">
            {customMiscFees.map((item) => {
              const itemSubtotal = item.type === 'flat' ? item.amount : item.unitCount * item.unitPrice;
              return (
                <div key={item.id} className="custom-misc-card">
                  <div className="custom-misc-top">
                    <div className="custom-misc-info">
                      <span className="custom-misc-name">{item.name}</span>
                      <span className="custom-misc-type-tag">
                        {item.type === 'flat' ? 'Flat Fee' : `${item.unitCount} pcs × ${formatVal(item.unitPrice)}`}
                      </span>
                    </div>
                    <div className="custom-misc-right">
                      <span className="custom-misc-amount">{formatVal(itemSubtotal)}</span>
                      <button
                        type="button"
                        className="trash-btn"
                        onClick={() => handleRemoveCustomMiscFee(item.id)}
                        title="Delete this item"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {/* Inline quick edit controls */}
                  <div className="custom-misc-edit-bar">
                    {item.type === 'flat' ? (
                      <div className="inline-edit-field">
                        <span className="inline-label">Amount:</span>
                        <div className="inline-input-box">
                          <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                          <input
                            type="number"
                            className="dual-input"
                            style={{ width: '70px', textAlign: 'right' }}
                            value={item.amount === 0 ? '' : item.amount}
                            onChange={(e) => handleUpdateCustomMiscFee(item.id, 'amount', Math.max(0, parseFloat(e.target.value) || 0))}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="inline-edit-dual">
                        <div className="inline-edit-field">
                          <span className="inline-label">Units:</span>
                          <div className="dual-stepper-box">
                            <button
                              type="button"
                              className="stepper-btn-mini stepper-minus"
                              onClick={() => handleUpdateCustomMiscFee(item.id, 'unitCount', Math.max(0, item.unitCount - 1))}
                              title="Decrease units"
                            >-</button>
                            <input
                              type="number"
                              className="dual-input"
                              style={{ width: '44px', textAlign: 'center' }}
                              value={item.unitCount}
                              onChange={(e) => handleUpdateCustomMiscFee(item.id, 'unitCount', Math.max(0, parseInt(e.target.value) || 0))}
                            />
                            <button
                              type="button"
                              className="stepper-btn-mini stepper-plus"
                              onClick={() => handleUpdateCustomMiscFee(item.id, 'unitCount', item.unitCount + 1)}
                              title="Increase units"
                            >+</button>
                          </div>
                        </div>
                        <div className="inline-edit-field">
                          <span className="inline-label">Price/Unit:</span>
                          <div className="inline-input-box">
                            <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                            <input
                              type="number"
                              className="dual-input"
                              style={{ width: '65px', textAlign: 'right' }}
                              value={item.unitPrice === 0 ? '' : item.unitPrice}
                              onChange={(e) => handleUpdateCustomMiscFee(item.id, 'unitPrice', Math.max(0, parseFloat(e.target.value) || 0))}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Add Row Section */}
        {!isAddingMiscFee ? (
          <button
            type="button"
            className="add-misc-trigger-btn"
            onClick={() => setIsAddingMiscFee(true)}
          >
            <Plus size={16} />
            <span>Add Misc Fee Item</span>
          </button>
        ) : (
          <div className="add-misc-form-box">
            <span className="form-box-title">➕ Add New Misc Fee Item</span>

            <div className="form-field-group">
              <label className="form-field-label">Item Name</label>
              <input
                type="text"
                className="form-text-input"
                placeholder="e.g. Parking, Props, Backdrop..."
                value={newFeeName}
                onChange={(e) => setNewFeeName(e.target.value)}
              />
            </div>

            <div className="form-field-group">
              <label className="form-field-label">Fee Input Type</label>
              <div className="type-toggle-grid">
                <button
                  type="button"
                  className={`type-btn ${newFeeType === 'flat' ? 'active' : ''}`}
                  onClick={() => setNewFeeType('flat')}
                >
                  💵 Flat Amount
                </button>
                <button
                  type="button"
                  className={`type-btn ${newFeeType === 'unit' ? 'active' : ''}`}
                  onClick={() => setNewFeeType('unit')}
                >
                  📦 Units × Price
                </button>
              </div>
            </div>

            {newFeeType === 'flat' ? (
              <div className="form-field-group">
                <label className="form-field-label">Expense Amount ({currency})</label>
                <div className="factor-input-wrapper">
                  <span className="currency-symbol">{currency}</span>
                  <input
                    type="number"
                    className="factor-input"
                    value={newFeeAmount === 0 ? '' : newFeeAmount}
                    onChange={(e) => setNewFeeAmount(Math.max(0, parseFloat(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
              </div>
            ) : (
              <div className="form-dual-grid">
                <div className="form-field-group">
                  <label className="form-field-label">Number of Units</label>
                  <input
                    type="number"
                    className="dual-input"
                    style={{ width: '100%', height: '44px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '0 8px', fontSize: '1rem' }}
                    value={newFeeUnitCount === 0 ? '' : newFeeUnitCount}
                    onChange={(e) => setNewFeeUnitCount(Math.max(0, parseInt(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
                <div className="form-field-group">
                  <label className="form-field-label">Price per Unit ({currency})</label>
                  <div className="factor-input-wrapper">
                    <span className="currency-symbol">{currency}</span>
                    <input
                      type="number"
                      className="factor-input"
                      value={newFeeUnitPrice === 0 ? '' : newFeeUnitPrice}
                      onChange={(e) => setNewFeeUnitPrice(Math.max(0, parseFloat(e.target.value) || 0))}
                      placeholder="0"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="form-actions-row">
              <button
                type="button"
                className="form-btn-save"
                onClick={handleAddCustomMiscFee}
              >
                Save Item
              </button>
              <button
                type="button"
                className="form-btn-cancel"
                onClick={() => {
                  setIsAddingMiscFee(false);
                  setNewFeeName('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`app-card-wrapper ${isExporting ? 'is-exporting' : ''}`} ref={appCardRef}>
      {/* Toast message notifications */}
      <div className={`toast-msg ${showToast ? 'show' : ''}`}>
        <span>✅ {toastMessage}</span>
      </div>

      {/* Compact Header Bar */}
      <header className="app-header" style={{ justifyContent: 'center' }}>
        <div className="logo-container">
          <img src="/litrato.svg" alt="Litrato Logo" style={{ height: '24px', width: 'auto' }} />
          <span className="logo-text">LITRATO STUDIO</span>
        </div>
      </header>

      {quotes && jobEntry && (
        <section className="job-entry-banner" aria-labelledby="job-entry-title">
          <div className="job-entry-text">
            <h2 id="job-entry-title" className="job-entry-title">{jobBanner.title}</h2>
            <p>{jobBanner.text}</p>
          </div>
          <button type="button" className="form-btn-cancel job-entry-cancel" onClick={leaveJobEntry}>
            {jobBanner.cancel}
          </button>
        </section>
      )}

      {quotes && (quoteEdit || jobEdit) && editBanner && (
        <section className="quote-edit-banner" aria-labelledby="quote-edit-title">
          <div className="quote-edit-text">
            <h2 id="quote-edit-title" className="quote-edit-title">{editBanner.title}</h2>
            <p>{editBanner.text}</p>
          </div>
          <button
            type="button"
            className={`form-btn-cancel ${jobEdit ? 'job-edit-cancel' : 'quote-edit-cancel'}`}
            onClick={jobEdit ? leaveJobEdit : leaveQuoteEdit}
          >
            {editBanner.cancel}
          </button>
        </section>
      )}

      {/* Tab Bar Mode Switcher */}
      <nav className="tab-bar">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'package' ? 'active' : ''}`}
          onClick={() => setActiveTab('package')}
        >
          💼 Package Rental
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'retail' ? 'active' : ''}`}
          onClick={() => setActiveTab('retail')}
        >
          🏪 Retail Booth
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'percent' ? 'active' : ''}`}
          onClick={() => setActiveTab('percent')}
        >
          ✂️ Percentage Cut
        </button>
      </nav>

      {/* Top Prominent Profit Dashboard Card */}
      <section className="dashboard-card">
        <span className="profit-main-label">⭐ {recordingJob ? 'NET PROFIT' : 'ESTIMATED NET PROFIT'} ⭐</span>
        <h1 className={`profit-main-value ${getProfitClass(currentNetProfit)}`}>
          {formatVal(currentNetProfit)}
        </h1>
        {/* Break-even is a prediction, so a record of what happened has none. */}
        {activeTab === 'retail' && !recordingJob && (
          <div className="breakeven-tag">
            🎯 Break-even: {breakEvenCopies} copies sold
          </div>
        )}

        <div className="dashboard-subbar">
          <div className="subbar-item">
            <span className="subbar-label">REVENUE</span>
            <span className="subbar-val" style={{ color: 'var(--profit)' }}>{formatVal(currentRevenue)}</span>
          </div>
          <div className="subbar-item">
            <span className="subbar-label">EXPENSES</span>
            <span className="subbar-val" style={{ color: 'var(--loss)' }}>{formatVal(currentExpenses)}</span>
          </div>
          <div className="subbar-item">
            <span className="subbar-label">MARGIN</span>
            <span className="subbar-val" style={{ color: 'var(--text-primary)' }}>{currentProfitMargin.toFixed(0)}%</span>
          </div>
        </div>
      </section>

      {/* 4 Interactive Factors in Single Viewport (No Scrolling) */}
      <main className="factors-container">
        {activeTab === 'package' ? (
          <>
            <div className="section-divider">
              <span>💵 REVENUE & INCOME</span>
            </div>

            {/* Mode 1 - Row 1: Package Price */}
            <div className="factor-row revenue-row">
              <div className="factor-info">
                <span className="factor-title">1. Package Price</span>
                <div className="factor-input-wrapper">
                  <span className="currency-symbol">{currency}</span>
                  <input
                    type="number"
                    className="factor-input"
                    value={rentalPrice === 0 ? '' : rentalPrice}
                    onChange={(e) => setRentalPrice(Math.max(0, parseFloat(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
              </div>
              <div className="row-steppers">
                <button type="button" className="stepper-btn stepper-minus" onClick={() => setRentalPrice(Math.max(0, rentalPrice - 1000))}>- 1k</button>
                <button type="button" className="stepper-btn stepper-plus" onClick={() => setRentalPrice(rentalPrice + 1000)}>+ 1k</button>
              </div>
            </div>

            <div className="section-divider">
              <span>💸 OPERATIONAL EXPENSES</span>
            </div>

            {/* Mode 1 - Row 2: Photo Prints (Volume & Cost per Print) */}
            <div className="factor-row-dual expense-row">
              <div className="dual-header">
                <span className="dual-title">2. Photo Prints</span>
                <span className="dual-badge">Total: {formatVal(printsCost)}</span>
              </div>
              <div className="dual-controls-grid">
                <div className="dual-control-item">
                  <span className="dual-control-label">Volume (pcs)</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setPrintQty(Math.max(0, printQty - 20))} title="Less prints">-</button>
                    <div className="dual-input-span">
                      <input
                        type="number"
                        className="dual-input"
                        value={printQty === 0 ? '' : printQty}
                        onChange={(e) => setPrintQty(Math.max(0, parseInt(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setPrintQty(printQty + 20)} title="More prints">+</button>
                  </div>
                </div>
                <div className="dual-control-item">
                  <span className="dual-control-label">Cost per Print</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setPrintCost(Math.max(0, printCost - 1))} title="Lower print cost">-</button>
                    <div className="dual-input-span">
                      <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                      <input
                        type="number"
                        className="dual-input"
                        value={printCost === 0 ? '' : printCost}
                        onChange={(e) => setPrintCost(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setPrintCost(printCost + 1)} title="Higher print cost">+</button>
                  </div>
                </div>
              </div>
            </div>

            {/* Mode 1 - Row 3: Staff Helpers (Headcount & Pay Rate) */}
            <div className="factor-row-dual expense-row">
              <div className="dual-header">
                <span className="dual-title">3. Staff Helpers</span>
                <span className="dual-badge">Total: {formatVal(staffCost)}</span>
              </div>
              <div className="dual-controls-grid">
                <div className="dual-control-item">
                  <span className="dual-control-label">Headcount</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setEmployeeCount(Math.max(0, employeeCount - 1))} title="Remove assistant">-</button>
                    <div className="dual-input-span">
                      <input
                        type="number"
                        className="dual-input"
                        value={employeeCount === 0 ? '' : employeeCount}
                        onChange={(e) => setEmployeeCount(Math.max(0, parseInt(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setEmployeeCount(employeeCount + 1)} title="Add assistant">+</button>
                  </div>
                </div>
                <div className="dual-control-item">
                  <span className="dual-control-label">Pay per Helper</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setEmployeeCost(Math.max(0, employeeCost - 50))} title="Lower pay">-</button>
                    <div className="dual-input-span">
                      <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                      <input
                        type="number"
                        className="dual-input"
                        value={employeeCost === 0 ? '' : employeeCost}
                        onChange={(e) => setEmployeeCost(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setEmployeeCost(employeeCost + 50)} title="Higher pay">+</button>
                  </div>
                </div>
              </div>
            </div>

            {/* Mode 1 - Row 4: Gas & Travel Fee */}
            <div className="factor-row expense-row">
              <div className="factor-info">
                <span className="factor-title">4. Gas & Travel</span>
              </div>
              <div className="factor-input-wrapper">
                <span className="currency-symbol">{currency}</span>
                <input
                  type="number"
                  className="factor-input"
                  value={transportCost === 0 ? '' : transportCost}
                  onChange={(e) => setTransportCost(Math.max(0, parseFloat(e.target.value) || 0))}
                  placeholder="0"
                />
              </div>
            </div>

            {/* Mode 1 - Row 5: Miscellaneous Fees Container */}
            {renderMiscFeesSection()}
          </>
        ) : activeTab === 'retail' ? (
          <>
            {/* Mode 2 - Revenue & Add-on Products */}
            {renderRevenueSection()}

            <div className="section-divider">
              <span>💸 OPERATIONAL EXPENSES</span>
            </div>

            {/* Mode 2 - Row 2: Space / Booth Rental Fee */}
            <div className="factor-row expense-row">
              <div className="factor-info">
                <span className="factor-title">2. Space Rental Fee</span>
                <div className="factor-input-wrapper">
                  <span className="currency-symbol">{currency}</span>
                  <input
                    type="number"
                    className="factor-input"
                    value={spaceRentalCost === 0 ? '' : spaceRentalCost}
                    onChange={(e) => setSpaceRentalCost(Math.max(0, parseFloat(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
              </div>
              <div className="row-steppers">
                <button type="button" className="stepper-btn stepper-minus" onClick={() => setSpaceRentalCost(Math.max(0, spaceRentalCost - 500))}>- 500</button>
                <button type="button" className="stepper-btn stepper-plus" onClick={() => setSpaceRentalCost(spaceRentalCost + 500)}>+ 500</button>
              </div>
            </div>

            {/* Mode 2 - Row 3: Staff Helpers + Print Production Cost (Dual Card) */}
            <div className="factor-row-dual expense-row">
              <div className="dual-header">
                <span className="dual-title">3. Production & Staff</span>
                <span className="dual-badge">Total: {formatVal(staffCost + printsCost)}</span>
              </div>
              <div className="dual-controls-grid">
                <div className="dual-control-item">
                  <span className="dual-control-label">Staff Count ({employeeCount})</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setEmployeeCount(Math.max(0, employeeCount - 1))} title="Remove assistant">-</button>
                    <div className="dual-input-span">
                      <input
                        type="number"
                        className="dual-input"
                        value={employeeCount === 0 ? '' : employeeCount}
                        onChange={(e) => setEmployeeCount(Math.max(0, parseInt(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setEmployeeCount(employeeCount + 1)} title="Add assistant">+</button>
                  </div>
                </div>
                <div className="dual-control-item">
                  <span className="dual-control-label">Pay per Helper</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setEmployeeCost(Math.max(0, employeeCost - 50))} title="Lower pay">-</button>
                    <div className="dual-input-span">
                      <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                      <input
                        type="number"
                        className="dual-input"
                        value={employeeCost === 0 ? '' : employeeCost}
                        onChange={(e) => setEmployeeCost(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setEmployeeCost(employeeCost + 50)} title="Higher pay">+</button>
                  </div>
                </div>
              </div>
              <div className="dual-controls-grid" style={{ marginTop: 'var(--space-1)', paddingTop: 'var(--space-2)', borderTop: '1px solid var(--border)' }}>
                <div className="dual-control-item" style={{ gridColumn: 'span 2' }}>
                  <span className="dual-control-label">Print Production Cost ({formatVal(printCost)}/copy × {printsSoldQty} pcs) = <strong>{formatVal(printsCost)}</strong></span>
                  <div className="dual-stepper-box" style={{ width: '100%', maxWidth: '240px' }}>
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setPrintCost(Math.max(0, printCost - 1))} title="Lower production cost">-</button>
                    <div className="dual-input-span">
                      <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                      <input
                        type="number"
                        className="dual-input"
                        value={printCost === 0 ? '' : printCost}
                        onChange={(e) => setPrintCost(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setPrintCost(printCost + 1)} title="Higher production cost">+</button>
                  </div>
                </div>
              </div>
            </div>

            {/* Mode 2 - Row 4: Gas & Travel */}
            <div className="factor-row expense-row">
              <div className="factor-info">
                <span className="factor-title">4. Gas & Travel</span>
              </div>
              <div className="factor-input-wrapper">
                <span className="currency-symbol">{currency}</span>
                <input
                  type="number"
                  className="factor-input"
                  value={transportCost === 0 ? '' : transportCost}
                  onChange={(e) => setTransportCost(Math.max(0, parseFloat(e.target.value) || 0))}
                  placeholder="0"
                />
              </div>
            </div>

            {/* Mode 2 - Row 5: Miscellaneous Fees Container */}
            {renderMiscFeesSection()}
          </>
        ) : (
          /* Mode 3 - Percentage Cut Mode */
          <>
            {/* Mode 3 - Revenue & Add-on Products */}
            {renderRevenueSection()}

            <div className="section-divider">
              <span>💸 OPERATIONAL EXPENSES</span>
            </div>

            {/* Mode 3 - Row 2: Organizer Cut (%) */}
            <div className="factor-row expense-row">
              <div className="factor-info">
                <span className="factor-title">2. Organizer Cut (%)</span>
                <div className="factor-input-wrapper">
                  <input
                    type="number"
                    className="factor-input"
                    value={commissionRate === 0 ? '' : commissionRate}
                    onChange={(e) => setCommissionRate(Math.max(0, parseFloat(e.target.value) || 0))}
                    placeholder="0"
                  />
                  <span className="currency-symbol" style={{ marginLeft: '4px' }}>% ({formatVal(organizerCut)})</span>
                </div>
              </div>
              <div className="row-steppers">
                <button type="button" className="stepper-btn stepper-minus" onClick={() => setCommissionRate(Math.max(0, commissionRate - 5))}>- 5%</button>
                <button type="button" className="stepper-btn stepper-plus" onClick={() => setCommissionRate(commissionRate + 5)}>+ 5%</button>
              </div>
            </div>

            {/* Mode 3 - Row 3: Staff Helpers + Print Production Cost (Dual Card) */}
            <div className="factor-row-dual expense-row">
              <div className="dual-header">
                <span className="dual-title">3. Production & Staff</span>
                <span className="dual-badge">Total: {formatVal(staffCost + printsCost)}</span>
              </div>
              <div className="dual-controls-grid">
                <div className="dual-control-item">
                  <span className="dual-control-label">Staff Count ({employeeCount})</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setEmployeeCount(Math.max(0, employeeCount - 1))} title="Remove assistant">-</button>
                    <div className="dual-input-span">
                      <input
                        type="number"
                        className="dual-input"
                        value={employeeCount === 0 ? '' : employeeCount}
                        onChange={(e) => setEmployeeCount(Math.max(0, parseInt(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setEmployeeCount(employeeCount + 1)} title="Add assistant">+</button>
                  </div>
                </div>
                <div className="dual-control-item">
                  <span className="dual-control-label">Pay per Helper</span>
                  <div className="dual-stepper-box">
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setEmployeeCost(Math.max(0, employeeCost - 50))} title="Lower pay">-</button>
                    <div className="dual-input-span">
                      <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                      <input
                        type="number"
                        className="dual-input"
                        value={employeeCost === 0 ? '' : employeeCost}
                        onChange={(e) => setEmployeeCost(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setEmployeeCost(employeeCost + 50)} title="Higher pay">+</button>
                  </div>
                </div>
              </div>
              <div className="dual-controls-grid" style={{ marginTop: 'var(--space-1)', paddingTop: 'var(--space-2)', borderTop: '1px solid var(--border)' }}>
                <div className="dual-control-item" style={{ gridColumn: 'span 2' }}>
                  <span className="dual-control-label">Print Production Cost ({formatVal(printCost)}/copy × {printsSoldQty} pcs) = <strong>{formatVal(printsCost)}</strong></span>
                  <div className="dual-stepper-box" style={{ width: '100%', maxWidth: '240px' }}>
                    <button type="button" className="stepper-btn-mini stepper-minus" onClick={() => setPrintCost(Math.max(0, printCost - 1))} title="Lower production cost">-</button>
                    <div className="dual-input-span">
                      <span className="currency-symbol" style={{ fontSize: '0.85em' }}>{currency}</span>
                      <input
                        type="number"
                        className="dual-input"
                        value={printCost === 0 ? '' : printCost}
                        onChange={(e) => setPrintCost(Math.max(0, parseFloat(e.target.value) || 0))}
                        placeholder="0"
                      />
                    </div>
                    <button type="button" className="stepper-btn-mini stepper-plus" onClick={() => setPrintCost(printCost + 1)} title="Higher production cost">+</button>
                  </div>
                </div>
              </div>
            </div>

            {/* Mode 3 - Row 4: Gas & Travel */}
            <div className="factor-row expense-row">
              <div className="factor-info">
                <span className="factor-title">4. Gas & Travel</span>
              </div>
              <div className="factor-input-wrapper">
                <span className="currency-symbol">{currency}</span>
                <input
                  type="number"
                  className="factor-input"
                  value={transportCost === 0 ? '' : transportCost}
                  onChange={(e) => setTransportCost(Math.max(0, parseFloat(e.target.value) || 0))}
                  placeholder="0"
                />
              </div>
            </div>

            {/* Mode 3 - Row 5: Miscellaneous Fees Container */}
            {renderMiscFeesSection()}
          </>
        )}
      </main>

      {/* Bottom Action Bar */}
      <footer className="actions-bar">
        {quotes && jobEntry && (
          <SaveSheet
            key={`job-${jobSource?.id ?? 'new'}`}
            sheet="job"
            quotes={quotes}
            copy={JOB_SAVE_COPY}
            triggerClassName="save-job-btn"
            inputs={inputs}
            figures={result}
            formatMoney={formatVal}
            initialName={jobSource?.name}
            initialDate={jobSource ? () => jobSource.eventDate : localToday}
            save={({ name, date }) =>
              quotes.repository.saveJob({ name, jobDate: date, inputs, figures: result, quoteId: jobSource?.id ?? null })}
            onSaved={(name) => {
              leaveJobEntry();
              triggerToast(JOB_SAVE_COPY.saved(name));
            }}
          />
        )}
        {quotes && quoteEdit && (
          <SaveSheet
            key={`edit-${quoteEdit.id}`}
            sheet="quote-edit"
            quotes={quotes}
            copy={QUOTE_EDIT_COPY}
            triggerClassName="save-quote-changes-btn"
            inputs={inputs}
            figures={result}
            formatMoney={formatVal}
            initialName={quoteEdit.name}
            initialDate={() => quoteEdit.eventDate}
            save={({ name, date }) =>
              quotes.repository.updateQuote(quoteEdit.id, { name, eventDate: date, inputs, figures: result })}
            onSaved={(name) => {
              leaveQuoteEdit();
              triggerToast(QUOTE_EDIT_COPY.saved(name));
            }}
          />
        )}
        {quotes && jobEdit && (
          <SaveSheet
            key={`job-edit-${jobEdit.id}`}
            sheet="job-edit"
            quotes={quotes}
            copy={JOB_EDIT_COPY}
            triggerClassName="save-job-changes-btn"
            inputs={inputs}
            figures={result}
            formatMoney={formatVal}
            initialName={jobEdit.name}
            initialDate={() => jobEdit.jobDate}
            save={({ name, date }) =>
              quotes.repository.updateJob(jobEdit.id, { name, jobDate: date, inputs, figures: result })}
            onSaved={(name) => {
              leaveJobEdit();
              triggerToast(JOB_EDIT_COPY.saved(name));
            }}
          />
        )}
        {quotes && !jobEntry && !quoteEdit && !jobEdit && (
          <SaveSheet
            key="quote"
            sheet="quote"
            quotes={quotes}
            copy={QUOTE_SAVE_COPY}
            triggerClassName="save-quote-btn"
            inputs={inputs}
            figures={result}
            formatMoney={formatVal}
            save={({ name, date }) => quotes.repository.saveQuote({ name, eventDate: date, inputs, figures: result })}
            onSaved={(name) => triggerToast(QUOTE_SAVE_COPY.saved(name))}
          />
        )}
        <button type="button" className="action-btn btn-primary" onClick={copyReportToClipboard}>
          <Copy size={18} />
          <span>Copy Text</span>
        </button>
        <button type="button" className="action-btn btn-success" onClick={handleExportImage}>
          <Share2 size={18} />
          <span>Save Image</span>
        </button>
        <button type="button" className="action-btn btn-secondary" onClick={handleReset}>
          <RefreshCw size={18} />
          <span>Reset</span>
        </button>
      </footer>
    </div>
  );
}

export default Calculator;

