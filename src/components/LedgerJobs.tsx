import { useEffect, useState } from 'react';
import { Plus, Receipt } from 'lucide-react';
import { BUSINESS_COST_COPY as COPY, businessCostDeleteError } from '../lib/business-costs';
import { MODE_LABELS } from '../lib/quotes';
import { jobDeleteErrorText, jobDeleteQuestion } from '../lib/jobs';
import { formatJobDate, formatMoney, groupLedgerByMonth, ledgerErrorText, profitClass } from '../lib/ledger';
import type { BusinessCost, Job, Repository, RepositoryError } from '../lib/repository';
import { effectClass, jobsMissingQuote, QUOTE_NOT_AVAILABLE, variancesByJob, type JobVariance } from '../lib/variance';
import BusinessCostSheet from './BusinessCostSheet';
import ConfirmSheet from './ConfirmSheet';
import JobDetails from './JobDetails';

type ListState =
  | { status: 'loading' }
  | { status: 'failed'; error: RepositoryError }
  | { status: 'loaded'; jobs: Job[]; costs: BusinessCost[]; variances: Map<string, JobVariance>; quoteMissing: Set<string> };

type Deleting =
  | { cost: BusinessCost; status: 'asking' | 'deleting' }
  | { cost: BusinessCost; status: 'failed'; message: string };

type DeletingJob =
  | { job: Job; status: 'asking' | 'deleting' }
  | { job: Job; status: 'failed'; message: string };

interface Props {
  repository: Repository;
  /** Opens a Job in the Calculator to correct it (issue #19). */
  onOpenJob: (job: Job) => void;
  /** True while the Calculator holds something else, which changing a Job must not replace. */
  blocked: boolean;
  onBlocked: () => void;
  /** Called after a Job is deleted, so a Quote it came from shows in Upcoming again. */
  onJobDeleted: () => void;
}

/**
 * The Ledger's Jobs and Business Costs (issues #18 and #30): newest first,
 * grouped by the month of their own date, each month headed by its profit,
 * the Jobs' net profit across Modes minus the Business Costs. A Business Cost
 * row looks unlike a Job (its own edge, icon and label) so it is never taken
 * for a Job's expenses. Tapping a Job opens its breakdown; tapping a Business
 * Cost opens it to change or delete. Both lists load each time the Ledger
 * opens, and if either can't load nothing is shown, because a month total
 * without one of them would be wrong. Offline says so (ADR-0003).
 *
 * A Job logged from a Quote also shows its variance (issue #31): how much
 * better or worse its net profit was than the Quote's stored prediction. The
 * Quotes load with the rest, and if they can't, nothing is shown either,
 * because a Job from a Quote without its variance would look like a Job with
 * no Quote. A Job with no Quote shows no variance at all, and a Job whose
 * Quote couldn't be read says `Quote not available`.
 *
 * A Job's breakdown offers Change, which opens it in the Calculator, and
 * Delete, which asks first (issue #19). A deleted Job leaves the list at once,
 * so its month's profit follows.
 */
function LedgerJobs({ repository, onOpenJob, blocked, onBlocked, onJobDeleted }: Props) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Job | null>(null);
  /** The Business Cost sheet: undefined closed, null adding, a cost changing it. */
  const [editing, setEditing] = useState<BusinessCost | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [deletingJob, setDeletingJob] = useState<DeletingJob | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([repository.listJobs(), repository.listBusinessCosts(), repository.listQuotes()]).then(([jobs, costs, quotes]) => {
      if (cancelled) return;
      if (!jobs.ok) setState({ status: 'failed', error: jobs.error });
      else if (!costs.ok) setState({ status: 'failed', error: costs.error });
      else if (!quotes.ok) setState({ status: 'failed', error: quotes.error });
      else {
        setState({
          status: 'loaded',
          jobs: jobs.value,
          costs: costs.value,
          variances: variancesByJob(jobs.value, quotes.value),
          quoteMissing: jobsMissingQuote(jobs.value, quotes.value),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [repository, attempt]);

  const retry = () => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  const updateCosts = (change: (costs: BusinessCost[]) => BusinessCost[]) =>
    setState((s) => (s.status === 'loaded' ? { ...s, costs: change(s.costs) } : s));

  const saved = (cost: BusinessCost, message: string) => {
    updateCosts((costs) => [...costs.filter((c) => c.id !== cost.id), cost]);
    setEditing(undefined);
    setNotice(message);
  };

  const confirmDelete = async () => {
    if (!deleting || deleting.status === 'deleting') return;
    const { cost } = deleting;
    setDeleting({ cost, status: 'deleting' });
    const result = await repository.deleteBusinessCost(cost.id);
    if (result.ok || result.error.kind === 'not-found') {
      updateCosts((costs) => costs.filter((c) => c.id !== cost.id));
      setDeleting(null);
      setNotice(result.ok ? COPY.deleted(cost.name) : businessCostDeleteError(result.error));
      return;
    }
    setDeleting({ cost, status: 'failed', message: businessCostDeleteError(result.error) });
  };

  const changeJob = (job: Job) => {
    setOpen(null);
    if (blocked) onBlocked();
    else onOpenJob(job);
  };

  const confirmDeleteJob = async () => {
    if (!deletingJob || deletingJob.status === 'deleting') return;
    const { job } = deletingJob;
    setDeletingJob({ job, status: 'deleting' });
    const result = await repository.deleteJob(job.id);
    if (result.ok || result.error.kind === 'not-found') {
      setState((s) => (s.status === 'loaded' ? { ...s, jobs: s.jobs.filter((j) => j.id !== job.id) } : s));
      setDeletingJob(null);
      setNotice(result.ok ? `Deleted Job: ${job.name}` : jobDeleteErrorText(result.error));
      if (result.ok && job.quoteId) onJobDeleted();
      return;
    }
    setDeletingJob({ job, status: 'failed', message: jobDeleteErrorText(result.error) });
  };

  const empty = state.status === 'loaded' && state.jobs.length === 0 && state.costs.length === 0;

  return (
    <section className="ledger-jobs" aria-labelledby="ledger-jobs-title" aria-busy={state.status === 'loading'}>
      <h2 id="ledger-jobs-title" className="upcoming-title">Jobs and Business Costs</h2>
      {state.status === 'loaded' && (
        <div className="business-cost-add">
          <button type="button" className="business-cost-add-btn" onClick={() => setEditing(null)}>
            <Plus size={18} />
            <span>{COPY.add}</span>
          </button>
          <p className="upcoming-hint">{COPY.addNote}</p>
        </div>
      )}
      {notice && <p className="upcoming-notice" role="status">{notice}</p>}
      {state.status === 'loading' ? (
        <p className="upcoming-note">Loading your Ledger…</p>
      ) : state.status === 'failed' ? (
        <div className="upcoming-failed">
          <p className="quote-sheet-problem" role="alert">{ledgerErrorText(state.error)}</p>
          <button type="button" className="action-btn btn-success upcoming-retry" onClick={retry}>Try again</button>
        </div>
      ) : empty ? (
        <div className="ledger-empty">
          <p className="upcoming-note">
            <strong>No Jobs or Business Costs yet.</strong> After an event, tap Log a
            Job above and enter what really happened: what you earned and what you
            spent. When you pay for the business itself, like equipment or repairs,
            tap Add a Business Cost.
          </p>
          <p className="upcoming-note">
            They appear here, newest first, and every month shows how much profit
            you made after Business Costs.
          </p>
        </div>
      ) : (
        <>
          {groupLedgerByMonth(state.jobs, state.costs).map((month) => (
            <section key={month.key} className="ledger-month" aria-label={month.label}>
              <header className="ledger-month-header">
                <h3 className="ledger-month-name">{month.label}</h3>
                <span className="ledger-month-total">
                  <span className="ledger-month-total-label">Profit</span>{' '}
                  <span className={profitClass(month.netProfit)}>{formatMoney(month.netProfit)}</span>
                </span>
              </header>
              {month.businessCosts > 0 && (
                <p className="ledger-month-split">
                  {COPY.split(formatMoney(month.jobsProfit), formatMoney(month.businessCosts))}
                </p>
              )}
              <ul className="ledger-job-list">
                {month.entries.map((entry) => {
                  if (entry.kind === 'business-cost') {
                    const { cost } = entry;
                    return (
                      <li key={`c-${cost.id}`} className="ledger-cost">
                        <button
                          type="button"
                          className="ledger-cost-open"
                          onClick={() => {
                            setNotice(null);
                            setEditing(cost);
                          }}
                          aria-label={`${COPY.kind} ${cost.name}: change or delete`}
                        >
                          <Receipt size={18} className="ledger-cost-icon" aria-hidden="true" />
                          <span className="ledger-job-main">
                            <span className="ledger-cost-name">{cost.name}</span>
                            <span className="ledger-job-meta">
                              {formatJobDate(cost.paidOn)} · <span className="ledger-cost-kind">{COPY.kind}</span>
                            </span>
                          </span>
                          <span className="ledger-cost-amount">−{formatMoney(cost.amount)}</span>
                        </button>
                      </li>
                    );
                  }
                  const { job } = entry;
                  const loss = job.figures.netProfit < 0;
                  const variance = state.variances.get(job.id);
                  return (
                    <li key={job.id} className={`ledger-job ${loss ? 'is-loss-row' : ''}`}>
                      <button
                        type="button"
                        className="ledger-job-open"
                        onClick={() => {
                          setNotice(null);
                          setOpen(job);
                        }}
                        aria-label={`${job.name}: see the breakdown`}
                      >
                        <span className="ledger-job-main">
                          <span className="ledger-job-name">{job.name}</span>
                          <span className="ledger-job-meta">
                            {formatJobDate(job.jobDate)} · {MODE_LABELS[job.inputs.mode]}
                            {loss && <span className="ledger-loss-tag"> · Loss</span>}
                          </span>
                          {variance && (
                            <span className={`ledger-job-variance ${effectClass(variance.effect)}`}>
                              {variance.words}
                            </span>
                          )}
                          {state.quoteMissing.has(job.id) && (
                            <span className="ledger-job-variance is-same ledger-job-quote-missing">{QUOTE_NOT_AVAILABLE}</span>
                          )}
                        </span>
                        <span className={`ledger-job-profit ${profitClass(job.figures.netProfit)}`}>
                          {formatMoney(job.figures.netProfit)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <p className="upcoming-hint">Tap a Job to see its full breakdown, change it or delete it. Tap a Business Cost to change it.</p>
        </>
      )}
      <JobDetails
        job={open}
        variance={open && state.status === 'loaded' ? (state.variances.get(open.id) ?? null) : null}
        quoteMissing={open !== null && state.status === 'loaded' && state.quoteMissing.has(open.id)}
        onClose={() => setOpen(null)}
        onChange={changeJob}
        onDelete={(job) => {
          setOpen(null);
          setDeletingJob({ job, status: 'asking' });
        }}
      />
      {editing !== undefined && (
        <BusinessCostSheet
          key={editing?.id ?? 'new'}
          repository={repository}
          cost={editing}
          onClose={() => setEditing(undefined)}
          onSaved={saved}
          onDelete={(cost) => {
            setEditing(undefined);
            setDeleting({ cost, status: 'asking' });
          }}
        />
      )}
      <ConfirmSheet
        open={deleting !== null}
        className="business-cost-delete-sheet"
        title={COPY.deleteTitle}
        cancelLabel={COPY.keep}
        confirmLabel={deleting?.status === 'deleting' ? 'Deleting…' : COPY.confirmDelete}
        busy={deleting?.status === 'deleting'}
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
      >
        <p className="quote-sheet-text">{deleting && COPY.deleteText(deleting.cost.name)}</p>
        {deleting?.status === 'failed' && <p className="quote-sheet-problem" role="alert">{deleting.message}</p>}
      </ConfirmSheet>
      {deletingJob && (() => {
        const question = jobDeleteQuestion(deletingJob.job.name, deletingJob.job.quoteId !== null);
        return (
          <ConfirmSheet
            open
            className="job-delete-sheet"
            title={question.title}
            cancelLabel={question.keep}
            confirmLabel={deletingJob.status === 'deleting' ? 'Deleting…' : question.confirm}
            busy={deletingJob.status === 'deleting'}
            onCancel={() => setDeletingJob(null)}
            onConfirm={confirmDeleteJob}
          >
            <p className="quote-sheet-text">{question.text}</p>
            {deletingJob.status === 'failed' && <p className="quote-sheet-problem" role="alert">{deletingJob.message}</p>}
          </ConfirmSheet>
        );
      })()}
    </section>
  );
}

export default LedgerJobs;
