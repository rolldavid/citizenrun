import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import { rowAge } from './row-age';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ZONE = 'America/New_York';
const NOW = new Date('2027-03-05T15:00:00Z');

describe('rowAge', () => {
  it('counts minutes and hours for one day, and then gives the day', () => {
    expect(rowAge('2027-03-05T14:59:30Z', ZONE, NOW, 'en', t)).toBe('now');
    expect(rowAge('2027-03-05T14:48:00Z', ZONE, NOW, 'en', t)).toBe('12m');
    expect(rowAge('2027-03-05T10:00:00Z', ZONE, NOW, 'en', t)).toBe('5h');
    expect(rowAge('2027-03-04T15:00:01Z', ZONE, NOW, 'en', t)).toBe('23h');
    expect(rowAge('2027-03-04T15:00:00Z', ZONE, NOW, 'en', t)).toBe('Mar 4');
  });

  it('names the year once it is another one', () => {
    expect(rowAge('2027-01-01T15:00:00Z', ZONE, NOW, 'en', t)).toBe('Jan 1');
    expect(rowAge('2026-12-30T15:00:00Z', ZONE, NOW, 'en', t)).toBe('Dec 30, 2026');
  });

  it("gives the day of the reader's zone, never the host's", async () => {
    const late = '2027-03-03T03:30:00Z';
    await eachZone((host) => {
      expect(rowAge(late, ZONE, NOW, 'en', t), host).toBe('Mar 2');
      expect(rowAge(late, 'Pacific/Kiritimati', NOW, 'en', t), host).toBe('Mar 3');
    });
  });

  it('a clock behind the server reads now', () => {
    expect(rowAge('2027-03-05T15:02:00Z', ZONE, NOW, 'en', t)).toBe('now');
  });
});
