import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import { dayLabel } from './day-label';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ZONE = 'America/New_York';

describe('dayLabel', () => {
  it('today and yesterday', async () => {
    await eachZone((host) => {
      const now = new Date('2027-03-05T15:00:00Z');
      expect(dayLabel('2027-03-05', ZONE, now, 'en', t), host).toBe('Today');
      expect(dayLabel('2027-03-04', ZONE, now, 'en', t), host).toBe('Yesterday');
    });
  });

  it('late evening is still today', async () => {
    await eachZone((host) => {
      // 22:30 on 5 March in New York, and already 6 March in UTC.
      const now = new Date('2027-03-06T03:30:00Z');
      expect(dayLabel('2027-03-05', ZONE, now, 'en', t), host).toBe('Today');
      expect(dayLabel('2027-03-04', ZONE, now, 'en', t), host).toBe('Yesterday');
      expect(dayLabel('2027-03-06', ZONE, now, 'en', t), host).toBe('Sat, Mar 6');
    });
  });

  it('other days', async () => {
    await eachZone((host) => {
      const now = new Date('2027-03-05T15:00:00Z');
      expect(dayLabel('2027-03-01', ZONE, now, 'en', t), host).toBe('Mon, Mar 1');
      expect(dayLabel('2027-03-03', ZONE, now, 'en', t), host).toBe('Wed, Mar 3');
      // Another year says so.
      expect(dayLabel('2026-12-30', ZONE, now, 'en', t), host).toBe('Dec 30, 2026');
    });
  });

  it('the day is that of the zone it is given, not of the host', async () => {
    await eachZone((host) => {
      // 5 March in New York and 6 March on Kiritimati at the same moment.
      const now = new Date('2027-03-05T15:00:00Z');
      expect(dayLabel('2027-03-06', 'Pacific/Kiritimati', now, 'en', t), host).toBe('Today');
      expect(dayLabel('2027-03-05', 'Pacific/Kiritimati', now, 'en', t), host).toBe('Yesterday');
    });
  });

  it('a new year starts in the zone', async () => {
    await eachZone((host) => {
      // 23:30 on 31 December 2026 in New York: 2027 has begun in UTC, and not here.
      const now = new Date('2027-01-01T04:30:00Z');
      expect(dayLabel('2026-12-28', ZONE, now, 'en', t), host).toBe('Mon, Dec 28');
      expect(dayLabel('2026-12-31', ZONE, now, 'en', t), host).toBe('Today');
    });
  });
});
