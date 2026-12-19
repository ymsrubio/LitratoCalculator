import type { Auth } from './useAuth';
import { createRepository, readDataApiConfig, type Repository } from '../lib/repository';
import { quoteAccess, type QuoteAccess } from '../lib/quotes';

const config = readDataApiConfig(import.meta.env.VITE_NEON_DATA_API_URL);

export interface Quotes {
  access: Exclude<QuoteAccess, 'unavailable'>;
  repository: Repository;
  signIn: () => void;
}

let repository: Repository | null = null;

/** One Repository per page, built on first use and only when it can work. */
function repositoryFor(getToken: Auth['getToken']): Repository | null {
  if (config.kind !== 'ready') return null;
  repository ??= createRepository({ url: config.url, getToken, fetch: globalThis.fetch.bind(globalThis) });
  return repository;
}

/**
 * What the Calculator and Ledger need for Quotes, or null when Quotes can't
 * work here (sign-in or the Data API isn't set up). Null means: render no
 * Quote UI at all, so the app is exactly as it was before accounts.
 */
export function useQuotes(auth: Auth): Quotes | null {
  const repo = repositoryFor(auth.getToken);
  const access = quoteAccess(auth.state, repo !== null);
  if (access === 'unavailable' || !repo) return null;
  return { access, repository: repo, signIn: auth.signIn };
}
