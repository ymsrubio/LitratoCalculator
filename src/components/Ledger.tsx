import { NotebookText } from 'lucide-react';

/**
 * Honest placeholder for the Ledger (CONTEXT.md § Ledger): the chronological
 * history of a user's Jobs and Business Costs, with profit totalled by month.
 * There is no account system yet (that's issue #16 and friends), so this
 * explains what will appear here and why it needs an Account, rather than
 * showing a blank page or faking a preview of data that doesn't exist.
 */
function Ledger() {
  return (
    <section className="placeholder-screen">
      <h1 className="placeholder-title">Ledger</h1>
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
      <p className="placeholder-body placeholder-note">
        The Ledger needs an Account so it can follow you to every device and
        survive a cleared cache. Sign-in isn't available yet — it's coming in a
        future update.
      </p>
    </section>
  );
}

export default Ledger;
