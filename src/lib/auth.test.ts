import { describe, it, expect } from 'vitest';
import { readAuthConfig, returnUrl, takeReturnError, toAccount } from './auth';

const AUTH_URL = 'https://ep-calm-tree-123.neonauth.us-east-2.aws.neon.tech/neondb/auth';

describe('readAuthConfig', () => {
  it('is ready when the Auth URL is set', () => {
    expect(readAuthConfig(AUTH_URL)).toEqual({ kind: 'ready', url: AUTH_URL });
  });

  it('ignores surrounding spaces and a trailing slash copied from the console', () => {
    expect(readAuthConfig(`  ${AUTH_URL}/ `)).toEqual({ kind: 'ready', url: AUTH_URL });
  });

  it('is missing when the variable is absent or blank, so sign-in is simply not offered', () => {
    expect(readAuthConfig(undefined)).toEqual({ kind: 'missing' });
    expect(readAuthConfig('')).toEqual({ kind: 'missing' });
    expect(readAuthConfig('   ')).toEqual({ kind: 'missing' });
  });

  it('is invalid when the value is not a web address, rather than crashing on first use', () => {
    expect(readAuthConfig('pk_live_123')).toEqual({ kind: 'invalid' });
    expect(readAuthConfig('ep-calm-tree-123.neonauth.aws.neon.tech')).toEqual({ kind: 'invalid' });
  });

  it('refuses plain http except on this machine, because the session must not travel unencrypted', () => {
    expect(readAuthConfig('http://ep-calm-tree-123.neonauth.aws.neon.tech/neondb/auth')).toEqual({ kind: 'invalid' });
    expect(readAuthConfig('http://localhost:3000/auth')).toEqual({ kind: 'ready', url: 'http://localhost:3000/auth' });
  });
});

describe('toAccount', () => {
  it("reads the signed-in person's name and email", () => {
    expect(toAccount({ session: {}, user: { name: 'Marites Rubio', email: 'marites@example.com' } }))
      .toEqual({ name: 'Marites Rubio', email: 'marites@example.com' });
  });

  it('keeps the email when Google gave no name', () => {
    expect(toAccount({ user: { name: '', email: 'marites@example.com' } }))
      .toEqual({ name: null, email: 'marites@example.com' });
    expect(toAccount({ user: { email: 'marites@example.com' } }))
      .toEqual({ name: null, email: 'marites@example.com' });
  });

  it('is signed out when there is no session', () => {
    expect(toAccount(null)).toBeNull();
    expect(toAccount(undefined)).toBeNull();
    expect(toAccount({ session: null, user: null })).toBeNull();
  });

  it('is signed out when the response has no usable email, rather than showing a blank identity', () => {
    expect(toAccount({ user: { name: 'No Email' } })).toBeNull();
    expect(toAccount({ user: { email: 42 } })).toBeNull();
    expect(toAccount('signed in')).toBeNull();
  });
});

describe('returnUrl', () => {
  it('sends the user back to the screen they signed in from', () => {
    expect(returnUrl({ origin: 'https://litrato-calculator.vercel.app', pathname: '/', hash: '#/account' }))
      .toBe('https://litrato-calculator.vercel.app/#/account');
  });

  it('names the Calculator when the address has no screen yet', () => {
    expect(returnUrl({ origin: 'https://litrato-calculator.vercel.app', pathname: '/', hash: '' }))
      .toBe('https://litrato-calculator.vercel.app/#/calculator');
  });

  it('never carries anything but a known screen back', () => {
    expect(returnUrl({ origin: 'https://litrato-calculator.vercel.app', pathname: '/', hash: '#/elsewhere?x=1' }))
      .toBe('https://litrato-calculator.vercel.app/#/calculator');
  });
});

describe('takeReturnError', () => {
  it('reports a failed or cancelled Google sign-in and strips it from the address', () => {
    expect(takeReturnError('https://litrato-calculator.vercel.app/?error=access_denied#/account')).toEqual({
      failed: true,
      cleanHref: 'https://litrato-calculator.vercel.app/#/account',
    });
  });

  it('leaves an ordinary address alone', () => {
    const href = 'https://litrato-calculator.vercel.app/#/account';
    expect(takeReturnError(href)).toEqual({ failed: false, cleanHref: href });
  });
});
