import { describe, expect, it } from 'vitest';
import { JOB_EDIT_COPY, JOB_ENTRY_BANNER, JOB_SAVE_COPY, jobDeleteErrorText, jobDeleteQuestion, jobEditBanner, jobFromQuoteBanner, localToday } from './jobs';
import { toIsoDate } from './repository';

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

describe('jobFromQuoteBanner', () => {
  it('names the Quote and says the Quote itself will not change', () => {
    const banner = jobFromQuoteBanner('Cruz wedding', toIsoDate('2027-03-14')!);
    expect(banner.title).toBe('Logging a Job from a Quote');
    expect(banner.text).toMatch(/Cruz wedding/);
    expect(banner.text).toMatch(/Sun, Mar 14, 2027/);
    expect(banner.text).toMatch(/Quote itself stays as it was/);
  });
});

describe('changing and deleting a Job (issue #19)', () => {
  it('names the Job and its date while it is open, and says Cancel puts the numbers back', () => {
    const banner = jobEditBanner('Cruz wedding', toIsoDate('2026-12-12')!);
    expect(banner.title).toBe('Changing a Job');
    expect(banner.text).toMatch(/“Cruz wedding”, from Sat, Dec 12, 2026/);
    expect(banner.text).toMatch(/Cancel puts back/);
    expect(JOB_EDIT_COPY.saved('Cruz wedding')).toBe('Updated Job: Cruz wedding');
    expect(JOB_EDIT_COPY.noun).toBe('Job');
  });

  it("asks before deleting, says it can't be undone, and says a Quote goes back to Upcoming", () => {
    const plain = jobDeleteQuestion('Mall weekend', false);
    expect(plain.text).toMatch(/can't be undone/);
    expect(plain.text).not.toMatch(/Quote/);
    const fromQuote = jobDeleteQuestion('Cruz wedding', true);
    expect(fromQuote.text).toMatch(/goes back to Upcoming/);
    expect([fromQuote.keep, fromQuote.confirm]).toEqual(['Keep it', 'Delete Job']);
  });

  it('says nothing was deleted when deleting fails, and plainly when it was already gone', () => {
    for (const error of [{ kind: 'signed-out' }, { kind: 'unreachable' }, { kind: 'rejected', status: 500 }] as const) {
      expect(jobDeleteErrorText(error)).toMatch(/not deleted/);
    }
    expect(jobDeleteErrorText({ kind: 'not-found' })).toMatch(/already deleted/);
  });
});
