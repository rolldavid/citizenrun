import { describe, expect, it } from 'vitest';
import { CronFieldError, cronFiresBetween, lastCronFire, nextCronFire } from './cron-next.ts';

const at = (iso: string) => new Date(iso);
const next = (cron: string, after: string) => nextCronFire(cron, at(after))?.toISOString() ?? null;

describe('nextCronFire', () => {
  it('hourly, daily, weekly, yearly', () => {
    expect(next('29 * * * *', '2026-12-06T10:15:00.000Z')).toBe('2026-12-06T10:29:00.000Z');
    expect(next('29 * * * *', '2026-12-06T23:45:00.000Z')).toBe('2026-12-07T00:29:00.000Z');
    expect(next('17 4 * * *', '2026-12-06T10:15:00.000Z')).toBe('2026-12-07T04:17:00.000Z');
    expect(next('17 4 * * *', '2026-12-31T05:00:00.000Z')).toBe('2027-01-01T04:17:00.000Z');
    // 2026-12-06 is a Sunday: the next Monday is 2026-12-07.
    expect(next('37 10 * * 1', '2026-12-06T10:15:00.000Z')).toBe('2026-12-07T10:37:00.000Z');
    expect(next('37 10 * * 1', '2026-12-07T10:37:00.000Z')).toBe('2026-12-14T10:37:00.000Z');
    expect(next('23 6 20 10 *', '2026-12-06T10:15:00.000Z')).toBe('2027-10-20T06:23:00.000Z');
    expect(next('23 6 20 10 *', '2026-10-20T06:22:59.999Z')).toBe('2026-10-20T06:23:00.000Z');
  });

  it('is strictly after the instant given', () => {
    expect(next('29 * * * *', '2026-12-06T10:29:00.000Z')).toBe('2026-12-06T11:29:00.000Z');
    expect(next('29 * * * *', '2026-12-06T10:28:30.000Z')).toBe('2026-12-06T10:29:00.000Z');
  });

  it('day of month or day of week', () => {
    // 2026-12-01 is a Tuesday; the Mondays of December 2026 are the 7th, 14th, 21st and 28th.
    expect(next('0 0 1 * 1', '2026-11-30T12:00:00.000Z')).toBe('2026-12-01T00:00:00.000Z');
    expect(next('0 0 1 * 1', '2026-12-01T00:00:00.000Z')).toBe('2026-12-07T00:00:00.000Z');
    expect(next('0 0 1 * 1', '2026-12-28T00:00:00.000Z')).toBe('2027-01-01T00:00:00.000Z');
  });

  it('reads lists, ranges, steps and 7 as Sunday', () => {
    expect(next('0,30 */6 * * *', '2026-12-06T06:10:00.000Z')).toBe('2026-12-06T06:30:00.000Z');
    expect(next('0,30 */6 * * *', '2026-12-06T06:30:00.000Z')).toBe('2026-12-06T12:00:00.000Z');
    // 2026-12-05 is a Saturday.
    expect(next('5 9 * * 1-5', '2026-12-05T12:00:00.000Z')).toBe('2026-12-07T09:05:00.000Z');
    expect(next('5 9 * * 7', '2026-12-05T12:00:00.000Z')).toBe('2026-12-06T09:05:00.000Z');
    expect(next('0 12 1-7/3 * *', '2026-12-02T00:00:00.000Z')).toBe('2026-12-04T12:00:00.000Z');
  });

  it('gives null when no fire falls within 400 days', () => {
    expect(nextCronFire('0 0 30 2 *', at('2026-12-06T00:00:00.000Z'))).toBeNull();
    // 29 February 2028 is within 400 days of 2027-02-01; from 2028-03-01 the next is in 2032.
    expect(next('0 0 29 2 *', '2027-02-01T00:00:00.000Z')).toBe('2028-02-29T00:00:00.000Z');
    expect(next('0 0 29 2 *', '2028-03-01T00:00:00.000Z')).toBeNull();
  });

  it('refuses a cron that is not five valid fields', () => {
    const now = at('2026-12-06T00:00:00.000Z');
    expect(() => nextCronFire('0 0 * *', now)).toThrow(CronFieldError);
    expect(() => nextCronFire('60 0 * * *', now)).toThrow(CronFieldError);
    expect(() => nextCronFire('0 0 * * 8', now)).toThrow(CronFieldError);
    expect(() => nextCronFire('5-1 0 * * *', now)).toThrow(CronFieldError);
    expect(() => nextCronFire('@daily', now)).toThrow(CronFieldError);
  });
});

describe('names and time zones', () => {
  it('reads the names of months and weekdays in any case', () => {
    expect(next('5 9 * * MON-FRI', '2026-12-05T12:00:00.000Z')).toBe('2026-12-07T09:05:00.000Z');
    expect(next('5 9 1 jan,Jul *', '2026-12-05T12:00:00.000Z')).toBe('2027-01-01T09:05:00.000Z');
    expect(() => nextCronFire('5 MON * * *', at('2026-12-05T12:00:00.000Z'))).toThrow(
      CronFieldError,
    );
  });

  const zone = (after: string) =>
    nextCronFire('30 2 * * *', at(after), 'America/New_York')?.toISOString();

  it('follows the clock of the zone', () => {
    expect(zone('2026-12-05T12:00:00.000Z')).toBe('2026-12-06T07:30:00.000Z');
    expect(zone('2026-07-05T12:00:00.000Z')).toBe('2026-07-06T06:30:00.000Z');
    expect(() => nextCronFire('30 2 * * *', at('2026-12-05T12:00:00.000Z'), 'Nowhere')).toThrow(
      CronFieldError,
    );
  });

  it('moves a skipped time to the jump and counts a repeated one once', () => {
    // The clocks jump from 2:00 to 3:00 on 14 March 2027 and go back at 2:00 on 7 November 2027.
    expect(zone('2027-03-13T12:00:00.000Z')).toBe('2027-03-14T07:00:00.000Z');
    const night = (from: string, until: string) =>
      cronFiresBetween('30 1 * * *', at(from), at(until), 'America/New_York');
    expect(night('2027-11-07T00:00:00.000Z', '2027-11-08T00:00:00.000Z')).toEqual({
      count: 1,
      first: at('2027-11-07T05:30:00.000Z'),
      last: at('2027-11-07T05:30:00.000Z'),
    });
  });
});

describe('cronFiresBetween and lastCronFire', () => {
  const count = (cron: string, from: string, until: string) =>
    cronFiresBetween(cron, at(from), at(until)).count;

  it('counts after the first moment and up to the second', () => {
    expect(count('0 12 * * *', '2026-12-01T12:00:00.000Z', '2026-12-02T12:00:00.000Z')).toBe(1);
    expect(count('0 12 * * *', '2026-12-01T12:00:00.000Z', '2026-12-02T11:59:59.000Z')).toBe(0);
    expect(count('0 12 * * *', '2026-12-02T12:00:00.000Z', '2026-12-01T12:00:00.000Z')).toBe(0);
  });

  it('holds over a month, a year and a leap day', () => {
    expect(count('*/5 * * * *', '2026-11-30T23:59:00.000Z', '2026-12-31T23:59:00.000Z')).toBe(
      31 * 288,
    );
    expect(count('47 */6 * * *', '2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')).toBe(
      365 * 4,
    );
    expect(count('23 6 20 10 *', '2026-01-01T00:00:00.000Z', '2029-01-01T00:00:00.000Z')).toBe(3);
    expect(count('0 1 29 2 *', '2026-01-01T00:00:00.000Z', '2033-01-01T00:00:00.000Z')).toBe(2);
  });

  it('finds the last fire, years back when it must', () => {
    const last = (cron: string, iso: string) => lastCronFire(cron, at(iso))?.toISOString() ?? null;
    expect(last('0 12 * * *', '2026-12-02T12:00:00.000Z')).toBe('2026-12-02T12:00:00.000Z');
    expect(last('0 12 * * *', '2026-12-02T11:59:00.000Z')).toBe('2026-12-01T12:00:00.000Z');
    expect(last('0 1 29 2 *', '2027-12-02T00:00:00.000Z')).toBe('2024-02-29T01:00:00.000Z');
    expect(last('0 0 30 2 *', '2027-12-02T00:00:00.000Z')).toBeNull();
  });
});
