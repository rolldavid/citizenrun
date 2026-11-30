import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import { dayNumber, mapToday } from './day-number.ts';

describe('dayNumber and mapToday', () => {
  it('dayNumber of the epoch is 0', async () => {
    await eachZone(() => {
      expect(dayNumber('1970-01-01')).toBe(0);
    });
  });

  it('dayNumber of 2027-03-05 is 20882', async () => {
    // 57 years from 1970 with 14 leap days, then 31 + 28 + 4 days into 2027.
    await eachZone(() => {
      expect(dayNumber('2027-03-05')).toBe(20882);
      expect(dayNumber('2028-03-01')).toBe(21244);
    });
  });

  it('lower48 turns the day at midnight in New York', async () => {
    await eachZone(() => {
      expect(mapToday('lower48', new Date('2027-03-05T04:59:59Z'))).toBe(20881);
      expect(mapToday('lower48', new Date('2027-03-05T05:00:00Z'))).toBe(20882);
    });
  });

  it('guam is a day ahead of the lower 48 in the afternoon UTC', async () => {
    await eachZone(() => {
      expect(mapToday('guam', new Date('2027-03-04T14:30:00Z'))).toBe(20882);
      expect(mapToday('lower48', new Date('2027-03-04T14:30:00Z'))).toBe(20881);
    });
  });

  it('bad dates throw', async () => {
    await eachZone(() => {
      expect(() => dayNumber('2027-3-5')).toThrow(RangeError);
      expect(() => dayNumber('2027-02-30')).toThrow(RangeError);
      expect(() => dayNumber('2027-13-01')).toThrow(RangeError);
      expect(() => dayNumber('')).toThrow(RangeError);
    });
  });
});
