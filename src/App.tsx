import { useState } from 'react';
import { useRoute } from './hooks/useRoute';
import { loadJobEntryBefore } from './lib/job-entry';
import { useAuth } from './hooks/useAuth';
import { useQuotes } from './hooks/useQuotes';
import Calculator from './components/Calculator';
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
 * Job-entry state (issue #28) lives here too: "Log a Job" on the Ledger
 * switches the Calculator into it, and saving or cancelling switches it off.
 * The Calculator keeps and restores its own numbers around it.
 */
function App() {
  const [route, navigate] = useRoute();
  const auth = useAuth();
  const quotes = useQuotes(auth);
  // Resumes after the reload that signing in with Google causes mid Job entry.
  const [jobEntry, setJobEntry] = useState(() => loadJobEntryBefore() !== null);

  const logJob = () => {
    setJobEntry(true);
    navigate('calculator');
  };

  return (
    <div className="app-shell">
      <main className="route-content">
        <div className="route-view" hidden={route !== 'calculator'}>
          <Calculator quotes={quotes} jobEntry={jobEntry} onLeaveJobEntry={() => setJobEntry(false)} />
        </div>
        {route === 'ledger' && (
          <div className="route-view">
            <Ledger quotes={quotes} onLogJob={logJob} />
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
