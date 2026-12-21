import { describe, expect, it } from 'vitest';
import { SAVE_RESUME_KEY, markSaveResume, takeSaveResume } from './save-resume';
import type { StorageLike } from './persistence';

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const blocked: StorageLike = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
  removeItem: () => { throw new Error('blocked'); },
};

describe('save resume', () => {
  it('gives back the sheet that asked for sign-in, once', () => {
    const storage = memoryStorage();
    markSaveResume('quote', storage);
    expect(storage.data.get(SAVE_RESUME_KEY)).toBe('quote');
    expect(takeSaveResume(storage)).toBe('quote');
    expect(takeSaveResume(storage)).toBeNull();
  });

  it('keeps only the latest sheet', () => {
    const storage = memoryStorage();
    markSaveResume('quote', storage);
    markSaveResume('job', storage);
    expect(takeSaveResume(storage)).toBe('job');
  });

  it('is nothing when no sheet asked', () => {
    expect(takeSaveResume(memoryStorage())).toBeNull();
  });

  it('never throws when storage is blocked or missing', () => {
    expect(() => markSaveResume('quote', blocked)).not.toThrow();
    expect(takeSaveResume(blocked)).toBeNull();
    expect(() => markSaveResume('quote', null)).not.toThrow();
    expect(takeSaveResume(null)).toBeNull();
  });
});
