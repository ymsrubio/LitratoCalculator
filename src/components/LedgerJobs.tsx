import { useEffect, useState } from 'react';
import { MODE_LABELS } from '../lib/quotes';
import { formatJobDate, formatMoney, groupJobsByMonth, jobsErrorText, profitClass } from '../lib/ledger';
import type { Job, Repository, RepositoryError } from '../lib/repository';
import { effectClass, variancesByJob, type JobVariance } from '../lib/variance';
import JobDetails from './JobDetails';

type ListState =
  | { status: 'loading' }
  | { status: 'failed'; error: RepositoryError }
  | { status: 'loaded'; jobs: Job[]; variances: Map<string, JobVariance> };

/**
 * The Ledger's Jobs (issue #18): newest first, grouped by the month they
 * happened in, each month headed by its total net profit across Modes. A loss
 * shows in `--loss`. Tapping a Job opens its full breakdown. Loads each time
 * the Ledger opens, so a Job logged a moment ago is already here. Reading
 * needs a connection (ADR-0003), and offline it says so rather than looking
 * empty.
 *
 * A Job logged from a Quote also shows its variance (issue #31): how much
 * better or worse its net profit was than the Quote's stored prediction. The
 * Quotes are read with the Jobs; if they can't be read, nothing is shown,
 * because a Job from a Quote without its variance would look like a Job with
 * no Quote. A Job with no Quote shows no variance at all.
 */
function LedgerJobs({ repository }: { repository: Repository }) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Job | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([repository.listJobs(), repository.listQuotes()]).then(([jobs, quotes]) => {
      if (cancelled) return;
      if (!jobs.ok) setState({ status: 'failed', error: jobs.error });
      else if (!quotes.ok) setState({ status: 'failed', error: quotes.error });
      else setState({ status: 'loaded', jobs: jobs.value, variances: variancesByJob(jobs.value, quotes.value) });
    });
    return () => {
      cancelled = true;
    };
  }, [repository, attempt]);

  const retry = () => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  return (
    <section className="ledger-jobs" aria-labelledby="ledger-jobs-title" aria-busy={state.status === 'loading'}>
      <h2 id="ledger-jobs-title" className="upcoming-title">Jobs</h2>
      {state.status === 'loading' ? (
        <p className="upcoming-note">Loading your Jobs…</p>
      ) : state.status === 'failed' ? (
        <div className="upcoming-failed">
          <p className="quote-sheet-problem" role="alert">{jobsErrorText(state.error)}</p>
          <button type="button" className="action-btn btn-success upcoming-retry" onClick={retry}>Try again</button>
        </div>
      ) : state.jobs.length === 0 ? (
        <div className="ledger-empty">
          <p className="upcoming-note">
            <strong>No Jobs yet.</strong> After an event, tap Log a Job above and
            enter what really happened: what you earned and what you spent.
          </p>
          <p className="upcoming-note">
            Each Job appears here, newest first, and every month shows how much
            profit you made in total.
          </p>
        </div>
      ) : (
        <>
          {groupJobsByMonth(state.jobs).map((month) => (
            <section key={month.key} className="ledger-month" aria-label={month.label}>
              <header className="ledger-month-header">
                <h3 className="ledger-month-name">{month.label}</h3>
                <span className="ledger-month-total">
                  <span className="ledger-month-total-label">Profit</span>{' '}
                  <span className={profitClass(month.netProfit)}>{formatMoney(month.netProfit)}</span>
                </span>
              </header>
              <ul className="ledger-job-list">
                {month.jobs.map((job) => {
                  const loss = job.figures.netProfit < 0;
                  const variance = state.variances.get(job.id);
                  return (
                    <li key={job.id} className={`ledger-job ${loss ? 'is-loss-row' : ''}`}>
                      <button
                        type="button"
                        className="ledger-job-open"
                        onClick={() => setOpen(job)}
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
          <p className="upcoming-hint">Tap a Job to see its full breakdown.</p>
        </>
      )}
      <JobDetails
        job={open}
        variance={open && state.status === 'loaded' ? (state.variances.get(open.id) ?? null) : null}
        onClose={() => setOpen(null)}
      />
    </section>
  );
}

export default LedgerJobs;
