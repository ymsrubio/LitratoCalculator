import { User } from 'lucide-react';
import type { Auth } from '../hooks/useAuth';
import type { AuthProblem } from '../lib/auth';

const PROBLEM_TEXT: Record<AuthProblem, string> = {
  'sign-in-failed': "Signing in with Google didn't finish. Please try again.",
  'sign-out-failed': "Couldn't sign out. Check your connection and try again.",
  unreachable: "Couldn't reach the sign-in service. Check your connection and try again.",
};

function Problem({ problem }: { problem: AuthProblem | null }) {
  if (!problem) return null;
  return <p className="account-problem" role="alert">{PROBLEM_TEXT[problem]}</p>;
}

function WhatSigningInUnlocks() {
  return (
    <p className="placeholder-body">
      An Account is one signed-in identity for your photobooth business. Once
      you're signed in, you can keep a calculation as a Quote for an upcoming
      event. After the event, you log what really happened as a Job, and your
      Jobs build into the Ledger, on this phone and any other device you sign
      in on.
    </p>
  );
}

/** The Account screen (CONTEXT.md § Account), one view per AuthState. */
function Account({ auth }: { auth: Auth }) {
  const { state } = auth;

  return (
    <section className="placeholder-screen" aria-busy={state.status === 'checking'}>
      <h1 className="placeholder-title">Account</h1>
      <div className="placeholder-art" aria-hidden="true">
        <User size={36} />
      </div>

      {state.status === 'signed-in' ? (
        <>
          <p className="placeholder-lead">You're signed in.</p>
          <div className="account-identity">
            {state.account.name && <p className="account-name">{state.account.name}</p>}
            <p className="account-email">{state.account.email}</p>
          </div>
          <p className="placeholder-body">
            Saving Quotes and Jobs to your Account is coming in the next
            update. Your calculation stays on this phone as it does now.
          </p>
          <Problem problem={state.problem} />
          <button type="button" className="action-btn btn-secondary account-button" onClick={auth.signOut}>
            Sign out
          </button>
        </>
      ) : state.status === 'signed-out' ? (
        <>
          <p className="placeholder-lead">Sign in to keep your work.</p>
          <WhatSigningInUnlocks />
          <Problem problem={state.problem} />
          <button type="button" className="action-btn btn-primary account-button" onClick={auth.signIn}>
            Sign in with Google
          </button>
          <p className="placeholder-body placeholder-note">
            No new password to remember. The Calculator keeps working fully
            without an account.
          </p>
        </>
      ) : state.status === 'checking' ? (
        <p className="placeholder-lead">Checking your account…</p>
      ) : (
        <>
          <p className="placeholder-lead">Sign-in isn't available yet.</p>
          <WhatSigningInUnlocks />
          <p className="placeholder-body placeholder-note">
            This copy of the app hasn't been connected to the sign-in service,
            so there's nothing to sign in to yet. The Calculator keeps working
            fully without an account.
          </p>
          <p className="placeholder-body placeholder-note account-setup-hint">
            {state.reason === 'missing'
              ? 'For whoever set up the app: VITE_NEON_AUTH_URL is not set. See docs/provisioning.md.'
              : "For whoever set up the app: VITE_NEON_AUTH_URL isn't a valid https address. See docs/provisioning.md."}
          </p>
        </>
      )}
    </section>
  );
}

export default Account;
