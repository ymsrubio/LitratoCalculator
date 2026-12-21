import { useRef, useState } from 'react';
import { useRoute } from './hooks/useRoute';
import { loadJobEntryBefore } from './lib/job-entry';
import { loadJobSource } from './lib/job-source';
import { loadQuoteEdit, type QuoteRef } from './lib/quote-edit';
import type { CalculatorTask } from './lib/quotes';
import type { Quote } from './lib/repository';
import { useAuth } from './hooks/useAuth';
import { useQuotes } from './hooks/useQuotes';
import Calculator, { type CalculatorHandle } from './components/Calculator';
import Ledger from './components/Ledger';
import Account from './components/Account';
import BottomNav from './components/BottomNav';

/**
 * The navigation shell (issue #14). Three destinations — Calculator, Ledger,
 * Account — live behind a persistent bottom bar; see src/lib/route.ts for the
 * routing logic and src/components/BottomNav.tsx for the bar itself.
 *
 * The Calculator is kept permanently mounted and only hidden via the `hidden`
 * attribute when another destination is active, rather than being unmounted
 * and remounted. That's what makes its in-progress values survive a trip to
 * Ledger or Account and back (issue #14's acceptance criterion) without
 * lifting its ~20 pieces of state out of the component — persisting those
 * values across a page reload is src/lib/persistence.ts (issue #12).
 * Auth state lives here (src/hooks/useAuth.ts), so Ledger and Account hold
 * none of their own and mount and unmount freely as the user navigates.
 * Quotes (src/hooks/useQuotes.ts) are derived from that same auth state and
 * are null whenever they can't work, which hides every piece of Quote UI.
 *
 * Two Calculator tasks live here too, at most one at a time: Job entry
 * (issue #28, "Log a Job" on the Ledger) and editing a Quote opened from
 * Upcoming (issue #27). The Calculator keeps and restores its own numbers
 * around either. Both resume after a reload, from sessionStorage. Job entry
 * may start from a Quote in Upcoming (issue #29): `jobSource` names it, and
 * the saved Job is linked to it.
 */
function App() {
  const [route, navigate] = useRoute();
  const auth = useAuth();
  const quotes = useQuotes(auth);
  const calculator = useRef<CalculatorHandle>(null);
  // Resumes after the reload that signing in with Google causes mid Job entry.
  const [jobEntry, setJobEntry] = useState(() => loadJobEntryBefore() !== null);
  const [jobSource, setJobSource] = useState<QuoteRef | null>(() => (jobEntry ? loadJobSource() : null));
  const [quoteEdit, setQuoteEdit] = useState<QuoteRef | null>(() => loadQuoteEdit()?.quote ?? null);

  const task: CalculatorTask | null = jobEntry
    ? { kind: 'job' }
    : quoteEdit
      ? { kind: 'quote', name: quoteEdit.name }
      : null;

  const logJob = () => {
    if (quoteEdit) return;
    setJobEntry(true);
    navigate('calculator');
  };

  const logJobFromQuote = (quote: Quote) => {
    if (task) return;
    const ref: QuoteRef = { id: quote.id, name: quote.name, eventDate: quote.eventDate };
    calculator.current?.startJobFrom(ref, quote.inputs);
    setJobSource(ref);
    setJobEntry(true);
    navigate('calculator');
  };

  const openQuote = (quote: Quote) => {
    if (task) return;
    const ref: QuoteRef = { id: quote.id, name: quote.name, eventDate: quote.eventDate };
    calculator.current?.openQuote(ref, quote.inputs);
    setQuoteEdit(ref);
    navigate('calculator');
  };

  return (
    <div className="app-shell">
      <main className="route-content">
        <div className="route-view" hidden={route !== 'calculator'}>
          <Calculator
            ref={calculator}
            quotes={quotes}
            jobEntry={jobEntry}
            onLeaveJobEntry={() => {
              setJobEntry(false);
              setJobSource(null);
            }}
            jobSource={jobSource}
            quoteEdit={quoteEdit}
            onLeaveQuoteEdit={() => setQuoteEdit(null)}
          />
        </div>
        {route === 'ledger' && (
          <div className="route-view">
            <Ledger
              quotes={quotes}
              task={task}
              onLogJob={logJob}
              onOpenQuote={openQuote}
              onLogJobFromQuote={logJobFromQuote}
              onGoToCalculator={() => navigate('calculator')}
            />
          </div>
        )}
        {route === 'account' && (
          <div className="route-view">
            <Account auth={auth} quotesAvailable={quotes !== null} />
          </div>
        )}
      </main>
      <BottomNav route={route} onNavigate={navigate} />
    </div>
  );
}

export default App;
