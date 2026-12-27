import { createI18n, ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { earlierWords, problemWords, refusalWords } from './share-words';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

/** A moment on the device's own calendar, so the test reads the same in every zone. */
function at(year: number, month: number, day: number, hour: number): Date {
  return new Date(year, month - 1, day, hour);
}
const now = at(2026, 11, 15, 9);
const said = (when: Date, replaceable = false): string =>
  earlierWords({ createdAt: when.toISOString(), replaceable }, t, { locale: 'en', now });

describe('earlierWords', () => {
  it('names the weekday of the last six days', () => {
    expect(said(at(2026, 11, 10, 18))).toBe('You shared this on Tuesday.');
    expect(said(at(2026, 11, 14, 23))).toBe('You shared this on Saturday.');
  });

  it('says today, and never the weekday that today is for the week before', () => {
    expect(said(at(2026, 11, 15, 1))).toBe('You shared this today.');
    expect(said(at(2026, 11, 8, 20))).toBe('You shared this on November 8.');
  });

  it('says first that a new share takes the place of an older one', () => {
    expect(said(at(2026, 10, 21, 12), true)).toBe(
      'You shared this on October 21. Sharing it again takes that share away, with its likes and comments.',
    );
    expect(said(at(2025, 10, 21, 12), true)).toBe(
      'You shared this on October 21, 2025. Sharing it again takes that share away, with its likes and comments.',
    );
  });
});

describe('the sentences', () => {
  it('every refusal says that the link still works', () => {
    for (const refusal of ['under_review', 'not_recorded', 'not_shareable', 'paused'] as const) {
      expect(refusalWords(refusal, t)).toContain('The link still works.');
    }
  });

  it('what is not here is said alike for every reason, with no word of a link', () => {
    expect(refusalWords('not_found', t)).toBe('This is not here. It may have been removed.');
  });

  it('every code has a sentence with no open value', () => {
    const codes = Object.keys(ERROR_CODES) as ErrorCode[]; // the table's own keys
    for (const code of codes) {
      expect(problemWords(code, t), code).not.toMatch(/\{\{|^errors:/u);
    }
    expect(problemWords('offline', t)).toBe('You are offline. Nothing is lost.');
    expect(problemWords('unknown', t)).toMatch(/^We don't know yet if it was shared\./u);
  });
});
