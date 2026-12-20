import { describe, expect, it } from 'vitest';
import { JOB_ENTRY_BANNER, JOB_SAVE_COPY, localToday } from './jobs';

describe('Job wording', () => {
  it('labels every step as logging a Job, never saving a Quote', () => {
    expect(JOB_SAVE_COPY.trigger).toBe('Save Job');
    expect(JOB_SAVE_COPY.title).toMatch(/Job/);
    expect(JOB_SAVE_COPY.submit).toBe('Save Job');
    expect(JOB_SAVE_COPY.saved('Reyes debut')).toBe('Logged Job: Reyes debut');
    expect(JOB_ENTRY_BANNER.title).toBe('Logging a Job');
    const words = [JOB_SAVE_COPY.trigger, JOB_SAVE_COPY.title, JOB_SAVE_COPY.submit, JOB_SAVE_COPY.signInTitle];
    for (const w of words) expect(w).not.toMatch(/Quote/);
  });
});

describe('localToday', () => {
  it("is the phone's own calendar day, not the UTC one", () => {
    // 11:30pm on Dec 19 in the phone's zone is still Dec 19 there.
    expect(localToday(new Date(2026, 11, 19, 23, 30))).toBe('2026-12-19');
    expect(localToday(new Date(2027, 0, 1, 0, 5))).toBe('2027-01-01');
  });
});
