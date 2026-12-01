import { describe, expect, it } from 'vitest';

import { eachZone } from '@citizenrun/shared/testing';

import { androidEventDates, iosEventDates, parseLocalDay } from './dates';
import type { LocalDay } from './dates';

function day(value: string): LocalDay {
  const parsed = parseLocalDay(value);
  if (parsed === null) {
    throw new Error(`fixture date ${value} did not parse`);
  }
  return parsed;
}

describe('calendar dates', () => {
  it('parses a calendar date', async () => {
    await eachZone(() => {
      expect(parseLocalDay('2027-03-05')).toEqual({ year: 2027, month: 3, day: 5 });
      expect(parseLocalDay('2027-12-31')).toEqual({ year: 2027, month: 12, day: 31 });
    });
  });

  it('refuses what is not a date', async () => {
    await eachZone(() => {
      for (const value of [
        '2027-02-29',
        '2027-13-01',
        '2027-00-10',
        '2027-04-31',
        '2027-04-00',
        '2027-3-5',
        '2027-03-05T00:00:00Z',
        ' 2027-03-05',
        '0027-03-05',
        '',
      ]) {
        expect(parseLocalDay(value)).toBeNull();
      }
      expect(parseLocalDay('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 });
      expect(parseLocalDay('2000-02-29')).toEqual({ year: 2000, month: 2, day: 29 });
      expect(parseLocalDay('2100-02-29')).toBeNull();
    });
  });

  it('iOS dates are local midnight in every zone', async () => {
    const zones: string[] = [];
    await eachZone((zone) => {
      zones.push(zone);
      const { startDate, endDate } = iosEventDates(day('2027-03-05'));
      expect(startDate.getFullYear()).toBe(2027);
      expect(startDate.getMonth()).toBe(2);
      expect(startDate.getDate()).toBe(5);
      expect(startDate.getHours()).toBe(0);
      expect(startDate.getMinutes()).toBe(0);
      expect(endDate.getTime()).toBe(startDate.getTime());
    });
    expect(zones).toEqual(['America/Los_Angeles', 'Pacific/Kiritimati']);
  });

  it('Android dates are UTC midnights in every zone', async () => {
    await eachZone(() => {
      const { startDate, endDate } = androidEventDates(day('2027-03-05'));
      expect(startDate.getTime()).toBe(Date.UTC(2027, 2, 5));
      expect(endDate.getTime()).toBe(Date.UTC(2027, 2, 6));
    });
  });

  it('month, year and leap ends roll over', async () => {
    await eachZone(() => {
      expect(androidEventDates(day('2027-12-31')).endDate.getTime()).toBe(Date.UTC(2028, 0, 1));
      expect(androidEventDates(day('2028-02-28')).endDate.getTime()).toBe(Date.UTC(2028, 1, 29));
      expect(androidEventDates(day('2027-02-28')).endDate.getTime()).toBe(Date.UTC(2027, 2, 1));
      expect(androidEventDates(day('2027-04-30')).endDate.getTime()).toBe(Date.UTC(2027, 4, 1));
    });
  });
});
