/**
 * Which Save sheet sent the user to sign in (issue #20). Signing in with
 * Google leaves the page and comes back to it, so the sheet that asked is
 * written down here first and opened again when the user returns signed in:
 * a Save attempt leads back to saving that same calculation (CONTEXT.md
 * § Calculator).
 *
 * It lives in sessionStorage, so it survives the redirect and ends with the
 * tab. It is read once per return and then forgotten, so a later sign-in from
 * the Account screen never reopens a sheet nobody asked for.
 */

import { getSessionStorage } from './job-entry';
import type { StorageLike } from './persistence';

export const SAVE_RESUME_KEY = 'litrato-calculator:save-resume:v1';

/** Remembers that the sheet called `sheet` is waiting for a sign-in. */
export function markSaveResume(sheet: string, storage: StorageLike | null = getSessionStorage()): void {
  try {
    storage?.setItem(SAVE_RESUME_KEY, sheet);
  } catch {
    // Storage blocked or full: the user signs in and taps Save again.
  }
}

/** The sheet waiting for a sign-in, if any, forgotten as it is read. */
export function takeSaveResume(storage: StorageLike | null = getSessionStorage()): string | null {
  if (!storage) return null;
  try {
    const sheet = storage.getItem(SAVE_RESUME_KEY);
    storage.removeItem(SAVE_RESUME_KEY);
    return sheet;
  } catch {
    return null;
  }
}
