import { useEffect, useState } from 'react';
import { ClipboardCheck, Trash2 } from 'lucide-react';
import type { Repository, Quote, RepositoryError } from '../lib/repository';
import {
  deleteErrorText,
  deleteQuestion,
  formatEventDate,
  listErrorText,
  MODE_LABELS,
} from '../lib/quotes';
import ConfirmSheet from './ConfirmSheet';

type ListState =
  | { status: 'loading' }
  | { status: 'failed'; error: RepositoryError }
  | { status: 'loaded'; quotes: Quote[] };

type Deleting =
  | { quote: Quote; status: 'asking' | 'deleting' }
  | { quote: Quote; status: 'failed'; message: string };

const formatMoney = (value: number) =>
  `₱${value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

interface Props {
  repository: Repository;
  /** Opens a Quote in the Calculator to change it (issue #27). */
  onOpen: (quote: Quote) => void;
  /** Logs what happened at a Quote's event as a Job linked to it (issue #29). */
  onLogJob: (quote: Quote) => void;
  /**
   * Set while the Calculator already holds a Job or another Quote: opening or
   * deleting then calls `onBlocked` instead, so nothing on screen is replaced.
   */
  blocked: boolean;
  onBlocked: () => void;
}

/**
 * The Ledger's Upcoming section (issues #17 and #27): the signed-in Account's
 * Quotes that haven't become a Job yet, latest event first. Tapping one opens
 * it in the Calculator; Log as Job (issue #29) logs what happened as a Job
 * linked to it, after which it leaves this list; the bin deletes it after
 * asking. Loads each time the Ledger opens, so a Quote saved
 * or changed a moment ago in the Calculator is already up to date, and a
 * deleted one leaves the list at once.
 */
function UpcomingQuotes({ repository, onOpen, onLogJob, blocked, onBlocked }: Props) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    repository.listUpcomingQuotes().then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'loaded', quotes: result.value } : { status: 'failed', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [repository, attempt]);

  const retry = () => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  const removeFromList = (id: string) =>
    setState((s) => (s.status === 'loaded' ? { ...s, quotes: s.quotes.filter((q) => q.id !== id) } : s));

  const askToDelete = (quote: Quote) => {
    if (blocked) return onBlocked();
    setNotice(null);
    setDeleting({ quote, status: 'asking' });
  };

  const confirmDelete = async () => {
    if (!deleting || deleting.status === 'deleting') return;
    const { quote } = deleting;
    setDeleting({ quote, status: 'deleting' });
    const result = await repository.deleteQuote(quote.id);
    if (result.ok || result.error.kind === 'not-found') {
      removeFromList(quote.id);
      setDeleting(null);
      setNotice(result.ok ? `Deleted Quote: ${quote.name}` : deleteErrorText(result.error));
      return;
    }
    setDeleting({ quote, status: 'failed', message: deleteErrorText(result.error) });
  };

  const question = deleting ? deleteQuestion(deleting.quote.name) : null;

  return (
    <section className="upcoming" aria-labelledby="upcoming-title" aria-busy={state.status === 'loading'}>
      <h2 id="upcoming-title" className="upcoming-title">Upcoming</h2>
      {notice && <p className="upcoming-notice" role="status">{notice}</p>}
      {state.status === 'loading' ? (
        <p className="upcoming-note">Loading your Quotes…</p>
      ) : state.status === 'failed' ? (
        <div className="upcoming-failed">
          <p className="quote-sheet-problem" role="alert">{listErrorText(state.error)}</p>
          <button type="button" className="action-btn btn-success upcoming-retry" onClick={retry}>Try again</button>
        </div>
      ) : state.quotes.length === 0 ? (
        <p className="upcoming-note">
          No Quotes yet. Price an upcoming event in the Calculator and tap
          Save as Quote, and it will appear here.
        </p>
      ) : (
        <>
          <ul className="upcoming-list">
            {state.quotes.map((quote) => (
              <li key={quote.id} className="upcoming-item">
                <button
                  type="button"
                  className="upcoming-item-open"
                  onClick={() => (blocked ? onBlocked() : onOpen(quote))}
                  aria-label={`Open ${quote.name} to change it`}
                >
                  <span className="upcoming-item-main">
                    <span className="upcoming-item-name">{quote.name}</span>
                    <span className="upcoming-item-meta">
                      {formatEventDate(quote.eventDate)} · {MODE_LABELS[quote.inputs.mode]}
                    </span>
                  </span>
                  <span className={`upcoming-item-profit ${quote.figures.netProfit < 0 ? 'is-loss' : 'is-profit'}`}>
                    {formatMoney(quote.figures.netProfit)}
                  </span>
                </button>
                <button
                  type="button"
                  className="upcoming-item-log"
                  onClick={() => (blocked ? onBlocked() : onLogJob(quote))}
                  aria-label={`Log ${quote.name} as a Job`}
                >
                  <ClipboardCheck size={16} />
                  <span>Log as Job</span>
                </button>
                <button
                  type="button"
                  className="upcoming-item-delete"
                  onClick={() => askToDelete(quote)}
                  aria-label={`Delete ${quote.name}`}
                  title="Delete Quote"
                >
                  <Trash2 size={18} />
                </button>
              </li>
            ))}
          </ul>
          <p className="upcoming-hint">Tap a Quote to change it. After the event, tap Log as Job to record what really happened.</p>
        </>
      )}

      <ConfirmSheet
        open={deleting !== null}
        className="delete-quote-sheet"
        title={question?.title ?? ''}
        cancelLabel={question?.keep ?? ''}
        confirmLabel={deleting?.status === 'deleting' ? 'Deleting…' : (question?.confirm ?? '')}
        busy={deleting?.status === 'deleting'}
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
      >
        <p className="quote-sheet-text">{question?.text}</p>
        {deleting?.status === 'failed' && <p className="quote-sheet-problem" role="alert">{deleting.message}</p>}
      </ConfirmSheet>
    </section>
  );
}

export default UpcomingQuotes;
