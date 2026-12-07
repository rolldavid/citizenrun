import { describe, expect, it } from 'vitest';
import { eachZone } from '../../testing/zones.ts';
import { englishT } from './english-t.fixtures.ts';
import { RELATIVE_AGE_LIMITS, relativeAge } from './relative-age.ts';

const t = englishT();
const NOW = new Date('2027-03-05T12:00:00.000Z');

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The instant `ms` before NOW, as an ISO string. */
function ago(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString();
}

function age(iso: string): string {
  return relativeAge(iso, NOW, 'en', t);
}

describe('L-relative-age', () => {
  it('the limits', () => {
    expect(RELATIVE_AGE_LIMITS).toEqual({
      nowSeconds: 60,
      minutes: 60,
      hours: 24,
      days: 7,
      weeksUntilDays: 35,
    });
  });

  it('under a minute is now, and a time ahead of now is now', async () => {
    await eachZone(() => {
      expect(age(ago(0))).toBe('now');
      expect(age(ago(59 * SECOND_MS))).toBe('now');
      expect(age('2027-03-05T12:05:00.000Z')).toBe('now');
    });
  });

  it('minutes, hours and days are floored', async () => {
    await eachZone(() => {
      expect(age(ago(60 * SECOND_MS))).toBe('1m');
      expect(age(ago(59 * MINUTE_MS + 59 * SECOND_MS))).toBe('59m');
      expect(age(ago(60 * MINUTE_MS))).toBe('1h');
      expect(age(ago(23 * HOUR_MS + 59 * MINUTE_MS))).toBe('23h');
      expect(age(ago(24 * HOUR_MS))).toBe('1d');
      expect(age(ago(6 * DAY_MS + 23 * HOUR_MS))).toBe('6d');
    });
  });

  it('weeks until 35 days', async () => {
    await eachZone(() => {
      expect(age(ago(7 * DAY_MS))).toBe('1w');
      expect(age(ago(34 * DAY_MS + 23 * HOUR_MS))).toBe('4w');
    });
  });

  it('older dates show the UTC date, with the year only when it is not the current UTC year', async () => {
    await eachZone(() => {
      expect(age('2027-01-29T12:00:00.000Z')).toBe('Jan 29');
      expect(age(ago(35 * DAY_MS))).toBe('Jan 29');
      expect(age('2027-01-01T00:30:00.000Z')).toBe('Jan 1');
      expect(age('2026-12-31T23:30:00.000Z')).toBe('Dec 31, 2026');
    });
  });

  it('a bad instant throws', () => {
    expect(() => age('not a date')).toThrow(RangeError);
  });
});
