/**
 * The only module that talks to Neon Auth (ADR-0002). Everything else sees
 * an AuthState and three actions, never the SDK.
 *
 * The session itself is held by Neon Auth, in a cookie on its own host. This
 * app stores nothing about who is signed in: on every load it asks Neon
 * Auth. The JWT Neon Auth issues is the only security boundary (ADR-0001),
 * and the only config the browser needs is the Auth URL, which is public.
 */

import { parseRoute, routeToHash } from './route';

export type AuthConfig =
  | { kind: 'ready'; url: string }
  | { kind: 'missing' }
  | { kind: 'invalid' };

export interface Account {
  name: string | null;
  email: string;
}

export type AuthProblem = 'sign-in-failed' | 'sign-out-failed' | 'unreachable';

export type AuthState =
  | { status: 'unconfigured'; reason: 'missing' | 'invalid' }
  | { status: 'checking' }
  | { status: 'signed-out'; problem: AuthProblem | null }
  | { status: 'signed-in'; account: Account; problem: AuthProblem | null };

export interface AuthClient {
  currentAccount(): Promise<Account | null>;
  signInWithGoogle(returnTo: string): Promise<void>;
  signOut(): Promise<void>;
  /**
   * The signed-in user's JWT for the Data API, or null when nobody is signed
   * in. Neon Auth caches it and fetches a fresh one when it expires.
   */
  token(): Promise<string | null>;
}

export function readAuthConfig(raw: string | undefined): AuthConfig {
  const value = raw?.trim();
  if (!value) return { kind: 'missing' };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { kind: 'invalid' };
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
    return { kind: 'invalid' };
  }
  return { kind: 'ready', url: value.replace(/\/+$/, '') };
}

/** Parses Neon Auth's session response, which is external data. */
export function toAccount(data: unknown): Account | null {
  if (!data || typeof data !== 'object') return null;
  const user = (data as { user?: unknown }).user;
  if (!user || typeof user !== 'object') return null;
  const { name, email } = user as { name?: unknown; email?: unknown };
  if (typeof email !== 'string' || email === '') return null;
  return { name: typeof name === 'string' && name.trim() !== '' ? name.trim() : null, email };
}

/**
 * Where Google sends the user back to: the screen they were on, minus any
 * query left by an earlier sign-in attempt. The screen is always named, so a
 * first visit at the bare address (no hash yet) still comes back to the
 * Calculator it was showing (issue #20).
 */
export function returnUrl(location: Pick<Location, 'origin' | 'pathname' | 'hash'>): string {
  return `${location.origin}${location.pathname}${routeToHash(parseRoute(location.hash))}`;
}

/**
 * Better Auth reports a failed or cancelled Google sign-in by sending the
 * user back with `?error=...`. Returns whether that happened, and the URL
 * with the parameter removed so a reload doesn't repeat the message.
 */
export function takeReturnError(href: string): { failed: boolean; cleanHref: string } {
  const url = new URL(href);
  if (!url.searchParams.has('error')) return { failed: false, cleanHref: href };
  url.searchParams.delete('error');
  url.searchParams.delete('error_description');
  return { failed: true, cleanHref: url.toString() };
}

export function connectAuth(url: string): AuthClient {
  // createInternalNeonAuth is what createAuthClient wraps: its `adapter` is
  // exactly createAuthClient's return value, and it also exposes the JWT.
  const neon = import('@neon/auth').then(({ createInternalNeonAuth }) => createInternalNeonAuth(url));
  const client = neon.then((auth) => auth.adapter);

  return {
    async token() {
      return (await neon).getJWTToken();
    },
    async currentAccount() {
      const { data, error } = await (await client).getSession();
      if (error) throw new Error(error.message ?? 'getSession failed');
      return toAccount(data);
    },
    async signInWithGoogle(returnTo) {
      const { error } = await (await client).signIn.social({
        provider: 'google',
        callbackURL: returnTo,
        errorCallbackURL: returnTo,
      });
      if (error) throw new Error(error.message ?? 'signIn.social failed');
    },
    async signOut() {
      const { error } = await (await client).signOut();
      if (error) throw new Error(error.message ?? 'signOut failed');
    },
  };
}
