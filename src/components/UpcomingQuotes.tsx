import { useEffect, useState } from 'react';
import type { Repository, Quote, RepositoryError } from '../lib/repository';
import { formatEventDate, listErrorText, MODE_LABELS } from '../lib/quotes';

type ListState =
  | { status: 'loading' }
  | { status: 'failed'; error: RepositoryError }
  | { status: 'loaded'; quotes: Quote[] };

const formatMoney = (value: number) =>
  `₱${value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/**
 * The Ledger's Upcoming section (issue #17): the signed-in Account's Quotes,
 * latest event first. Loads each time the Ledger opens, so a Quote saved a
 * moment ago in the Calculator is already here.
 */
function UpcomingQuotes({ repository }: { repository: Repository }) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    repository.listQuotes().then((result) => {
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

  return (
    <section className="upcoming" aria-labelledby="upcoming-title" aria-busy={state.status === 'loading'}>
      <h2 id="upcoming-title" className="upcoming-title">Upcoming</h2>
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
        <ul className="upcoming-list">
          {state.quotes.map((quote) => (
            <li key={quote.id} className="upcoming-item">
              <div className="upcoming-item-main">
                <span className="upcoming-item-name">{quote.name}</span>
                <span className="upcoming-item-meta">
                  {formatEventDate(quote.eventDate)} · {MODE_LABELS[quote.inputs.mode]}
                </span>
              </div>
              <span className={`upcoming-item-profit ${quote.figures.netProfit < 0 ? 'is-loss' : 'is-profit'}`}>
                {formatMoney(quote.figures.netProfit)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default UpcomingQuotes;
