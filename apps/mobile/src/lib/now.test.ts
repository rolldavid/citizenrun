import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import { msUntilNextLocalMidnight, nextDayIn } from './now';

describe('msUntilNextLocalMidnight', () => {
  it('counts to the next local midnight', async () => {
    await eachZone((zone) => {
      expect(msUntilNextLocalMidnight(new Date(2027, 2, 5, 23, 59, 0)), zone).toBe(60_000);
      expect(msUntilNextLocalMidnight(new Date(2027, 2, 5, 0, 0, 0)), zone).toBe(86_400_000);
    });
  });

  it('never answers below 1', async () => {
    await eachZone((zone) => {
      const lastMoment = new Date(2027, 2, 6, 0, 0, 0).getTime() - 1;
      expect(msUntilNextLocalMidnight(new Date(lastMoment)), zone).toBe(1);
      expect(msUntilNextLocalMidnight(new Date(2027, 2, 5, 12, 0, 0)), zone).toBeGreaterThanOrEqual(
        1,
      );
    });
  });
});

describe('nextDayIn', () => {
  it("is the first moment of the zone's next day, across the changes of its clock", () => {
    const next = (zone: string, now: string): string =>
      nextDayIn(zone, new Date(now)).toISOString();
    expect(next('America/New_York', '2026-12-25T17:00:00.000Z')).toBe('2026-12-26T05:00:00.000Z');
    expect(next('Pacific/Honolulu', '2026-12-26T05:00:00.000Z')).toBe('2026-12-26T10:00:00.000Z');
    expect(next('America/New_York', '2026-12-26T04:59:59.999Z')).toBe('2026-12-26T05:00:00.000Z');
    expect(next('America/New_York', '2026-12-26T05:00:00.000Z')).toBe('2026-12-27T05:00:00.000Z');
    // A day of 25 hours, and one of 23.
    expect(next('America/New_York', '2026-11-01T04:00:00.000Z')).toBe('2026-11-02T05:00:00.000Z');
    expect(next('America/New_York', '2027-03-14T05:00:00.000Z')).toBe('2027-03-15T04:00:00.000Z');
  });
});
