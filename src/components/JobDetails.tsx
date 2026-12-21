import { useEffect, useRef } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { formatEventDate, MODE_LABELS } from '../lib/quotes';
import { formatMoney, jobBreakdown, profitClass, type BreakdownLine } from '../lib/ledger';
import type { Job } from '../lib/repository';

interface Props {
  /** The Job to show, or null when the sheet is closed. */
  job: Job | null;
  onClose: () => void;
  /** Opens the Job in the Calculator to correct it (issue #19). */
  onChange: (job: Job) => void;
  /** Asks before deleting the Job (issue #19). */
  onDelete: (job: Job) => void;
}

function Lines({ title, lines, kind }: { title: string; lines: BreakdownLine[]; kind: 'revenue' | 'expense' }) {
  return (
    <section className={`job-details-group job-details-${kind}`}>
      <h3 className="job-details-heading">{title}</h3>
      <ul className="job-details-lines">
        {lines.map((line) => (
          <li key={line.label} className="job-details-line">
            <span className="job-details-label">
              {line.label}
              {line.detail && <span className="job-details-detail">{line.detail}</span>}
            </span>
            <span className="job-details-amount">{formatMoney(line.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One Job's full breakdown (issue #18): its four figures, then every revenue
 * and expense line with the inputs that produced it. Change opens it in the
 * Calculator and Delete asks first (issue #19); the Android back button and
 * Escape close it.
 */
function JobDetails({ job, onClose, onChange, onDelete }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (job && !dialog.open) dialog.showModal();
    if (!job && dialog.open) dialog.close();
  }, [job]);

  const breakdown = job ? jobBreakdown(job) : null;

  return (
    <dialog
      ref={dialogRef}
      className="quote-sheet job-details-sheet"
      aria-labelledby="job-details-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {job && breakdown && (
        <div className="quote-sheet-body">
          <h2 id="job-details-title" className="quote-sheet-title">{job.name}</h2>
          <p className="quote-sheet-summary">
            {formatEventDate(job.jobDate)} · {MODE_LABELS[job.inputs.mode]}
          </p>
          <dl className="job-details-figures">
            <div>
              <dt>Net profit</dt>
              <dd className={`job-details-net ${profitClass(job.figures.netProfit)}`}>{formatMoney(job.figures.netProfit)}</dd>
            </div>
            <div>
              <dt>Revenue</dt>
              <dd>{formatMoney(job.figures.grossRevenue)}</dd>
            </div>
            <div>
              <dt>Expenses</dt>
              <dd className="is-loss">{formatMoney(job.figures.totalExpenses)}</dd>
            </div>
            <div>
              <dt>Margin</dt>
              <dd>{Math.round(job.figures.profitMargin)}%</dd>
            </div>
          </dl>
          <Lines title="Revenue" lines={breakdown.revenue} kind="revenue" />
          <Lines title="Expenses" lines={breakdown.expenses} kind="expense" />
          <div className="job-details-manage">
            <button type="button" className="form-btn-cancel job-details-change" onClick={() => onChange(job)}>
              <Pencil size={16} aria-hidden="true" />
              <span>Change this Job</span>
            </button>
            <button type="button" className="job-details-delete" onClick={() => onDelete(job)}>
              <Trash2 size={16} aria-hidden="true" />
              <span>Delete Job</span>
            </button>
          </div>
          <div className="form-actions-row">
            <button type="button" className="form-btn-save" onClick={onClose}>Close</button>
          </div>
        </div>
      )}
    </dialog>
  );
}

export default JobDetails;
