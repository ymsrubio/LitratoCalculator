import { useState } from 'react';
import { ClipboardPlus, NotebookText } from 'lucide-react';
import type { Quotes } from '../hooks/useQuotes';
import { busyText, type CalculatorTask } from '../lib/quotes';
import type { Job, Quote } from '../lib/repository';
import ConfirmSheet from './ConfirmSheet';
import LedgerJobs from './LedgerJobs';
import UpcomingQuotes from './UpcomingQuotes';

interface LedgerProps {
  quotes: Quotes | null;
  /** What the Calculator is already busy with, if anything. */
  task: CalculatorTask | null;
  onLogJob: () => void;
  onOpenQuote: (quote: Quote) => void;
  /** Starts logging a Job from a Quote in Upcoming (issue #29). */
  onLogJobFromQuote: (quote: Quote) => void;
  /** Opens a logged Job in the Calculator to correct it (issue #19). */
  onOpenJob: (job: Job) => void;
  onGoToCalculator: () => void;
}

/**
 * The Ledger (CONTEXT.md § Ledger): the chronological history of a user's
 * Jobs and Business Costs, with profit totalled by month. Signed in, the
 * section below Upcoming lists Jobs (issue #18) and Business Costs (issue #30)
 * by month, each month's profit being its Jobs' net profit minus its Business
 * Costs, and Business Costs are added, changed and deleted there; otherwise
 * this explains what will appear here.
 *
 * Signed in, the Upcoming section lists the Account's Quotes (issue #17).
 * "Log a Job" opens the Calculator in Job-entry state (issue #28); signed out,
 * its Save Job offers sign-in. Tapping a Quote opens it in the Calculator to
 * change it, and its bin deletes it after asking (issue #27). While the
 * Calculator already holds a Job or a Quote, opening a Quote or logging a Job
 * explains that instead of replacing it. A Job's breakdown offers to change it
 * in the Calculator or delete it (issue #19), under the same rule; deleting a
 * Job from a Quote brings that Quote back to Upcoming. When Quotes and Jobs can't work here
 * (`quotes` is null), the screen is exactly as it was before accounts.
 */
function Ledger({ quotes, task, onLogJob, onOpenQuote, onLogJobFromQuote, onOpenJob, onGoToCalculator }: LedgerProps) {
  const [showBusy, setShowBusy] = useState(false);
  // Upcoming reloads after a Job is deleted, so the Quote it came from is back.
  const [upcomingLoad, setUpcomingLoad] = useState(0);
  const logJob = () => (task && task.kind !== 'job' ? setShowBusy(true) : onLogJob());

  return (
    <section className="placeholder-screen">
      <h1 className="placeholder-title">Ledger</h1>
      {quotes && (
        <div className="log-job">
          <button type="button" className="action-btn btn-success log-job-btn" onClick={logJob}>
            <ClipboardPlus size={18} />
            <span>Log a Job</span>
          </button>
          <p className="log-job-note">
            Record an event that already happened, with what you really earned
            and spent.
          </p>
        </div>
      )}
      {quotes?.access === 'signed-in' && (
        <UpcomingQuotes
          key={upcomingLoad}
          repository={quotes.repository}
          onOpen={onOpenQuote}
          onLogJob={onLogJobFromQuote}
          blocked={task !== null}
          onBlocked={() => setShowBusy(true)}
        />
      )}
      {task && (
        <ConfirmSheet
          open={showBusy}
          className="busy-sheet"
          title="Finish what's in the Calculator first"
          cancelLabel="Not now"
          confirmLabel="Go to Calculator"
          onCancel={() => setShowBusy(false)}
          onConfirm={() => {
            setShowBusy(false);
            onGoToCalculator();
          }}
        >
          <p className="quote-sheet-text">{busyText(task)}</p>
        </ConfirmSheet>
      )}
      {quotes?.access === 'signed-in' ? (
        <LedgerJobs
          repository={quotes.repository}
          onOpenJob={onOpenJob}
          blocked={task !== null}
          onBlocked={() => setShowBusy(true)}
          onJobDeleted={() => setUpcomingLoad((n) => n + 1)}
        />
      ) : (
        <>
          <div className="placeholder-art" aria-hidden="true">
            <NotebookText size={36} />
          </div>
          <p className="placeholder-lead">Your Jobs and Business Costs will live here.</p>
          <p className="placeholder-body">
            A Job is an event that really happened. You log it afterwards, from its
            Quote or on its own. Business Costs are what you spend on the business
            itself, like equipment, repairs, and supplies.
          </p>
          <p className="placeholder-body">
            Each month, the Ledger adds up your Jobs' profit and takes away your
            Business Costs, so you can see how the business is really doing. For a
            Job that began as a Quote, you'll also see how it turned out compared
            with what you expected.
          </p>
          {quotes ? (
            <p className="placeholder-body placeholder-note">
              The Ledger needs an Account so it can follow you to every device
              and survive a cleared cache. Sign in on the Account tab to see your
              saved Quotes and Jobs here.
            </p>
          ) : (
            <p className="placeholder-body placeholder-note">
              The Ledger needs an Account so it can follow you to every device and
              survive a cleared cache. Sign-in isn't available yet — it's coming in a
              future update.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default Ledger;
