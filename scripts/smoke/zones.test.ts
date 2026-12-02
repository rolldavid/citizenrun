import { isQuietHour, nextQuietEnd } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ZONE_MARGIN_MINUTES, pickZones } from './zones.ts';

const MINUTE_MS = 60_000;

describe('zones', () => {
  it('always finds both zones', () => {
    // 2027-03-14 is the change to summer time in the United States.
    const start = Date.parse('2027-03-14T00:00:00Z');
    for (let i = 0; i < 96; i += 1) {
      const now = new Date(start + i * 15 * MINUTE_MS);
      const later = new Date(now.getTime() + ZONE_MARGIN_MINUTES * MINUTE_MS);
      const { quiet, day, quietEnd } = pickZones(now);
      expect(isQuietHour(now, quiet)).toBe(true);
      expect(isQuietHour(later, quiet)).toBe(true);
      expect(isQuietHour(now, day)).toBe(false);
      expect(isQuietHour(later, day)).toBe(false);
      expect(quietEnd.getTime()).toBeGreaterThan(later.getTime());
    }
  });

  it('quiet end is the next 08:00', () => {
    const now = new Date('2027-03-02T03:30:00Z');
    expect(nextQuietEnd(now, 'America/Chicago').toISOString()).toBe('2027-03-02T14:00:00.000Z');
    const picked = pickZones(now);
    expect(picked.quietEnd.getTime()).toBe(nextQuietEnd(now, picked.quiet).getTime());
  });
});
