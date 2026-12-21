import { useEffect, useState } from 'react';
import {
  connectAuth,
  readAuthConfig,
  returnUrl,
  takeReturnError,
  type AuthState,
} from '../lib/auth';

const config = readAuthConfig(import.meta.env.VITE_NEON_AUTH_URL);
const client = config.kind === 'ready' ? connectAuth(config.url) : null;
const getToken = async (): Promise<string | null> => (client ? client.token() : null);

export interface Auth {
  state: AuthState;
  signIn: () => void;
  signOut: () => void;
  /** The Data API JWT, or null when signed out. Stable across renders. */
  getToken: () => Promise<string | null>;
}

/**
 * Asks Neon Auth who is signed in once per page load. Mounted in App rather
 * than the Account screen, so a return from Google is completed whichever
 * screen it lands on, and later screens can read the same state.
 */
export function useAuth(): Auth {
  const [state, setState] = useState<AuthState>(() =>
    config.kind === 'ready' ? { status: 'checking' } : { status: 'unconfigured', reason: config.kind },
  );

  // Read once, when the page loads: the effect below strips the parameter, so
  // an effect run twice (React's StrictMode does that in development) would
  // otherwise lose the failure on its second run.
  const [returnError] = useState(() => takeReturnError(window.location.href));

  useEffect(() => {
    if (!client) return;
    const { failed, cleanHref } = returnError;
    if (failed) history.replaceState(history.state, '', cleanHref);
    let cancelled = false;
    client.currentAccount().then(
      (account) => {
        if (cancelled) return;
        setState(account
          ? { status: 'signed-in', account, problem: null }
          : { status: 'signed-out', problem: failed ? 'sign-in-failed' : null });
      },
      () => {
        if (!cancelled) setState({ status: 'signed-out', problem: 'unreachable' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [returnError]);

  const signIn = () => {
    if (!client || state.status !== 'signed-out') return;
    setState({ status: 'checking' });
    client.signInWithGoogle(returnUrl(window.location)).catch(() => {
      setState({ status: 'signed-out', problem: 'sign-in-failed' });
    });
  };

  const signOut = () => {
    if (!client || state.status !== 'signed-in') return;
    const signedIn = state;
    setState({ status: 'checking' });
    client.signOut().then(
      () => setState({ status: 'signed-out', problem: null }),
      () => setState({ ...signedIn, problem: 'sign-out-failed' }),
    );
  };

  return { state, signIn, signOut, getToken };
}
