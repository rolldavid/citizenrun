import { afterEach, describe, expect, it, vi } from 'vitest';
import { addBusinessDays } from './business-days.ts';

// Every case runs with the process zone set to UTC and to Pacific/Kiritimati (UTC+14), so the
// result never depends on the machine's zone.
const ZONES = ['UTC', 'Pacific/Kiritimati'] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

function inEachZone(body: () => void): void {
  for (const zone of ZONES) {
    vi.stubEnv('TZ', zone);
    body();
  }
}

const at = (iso: string): Date => new Date(iso);

describe('addBusinessDays', () => {
  it('Friday plus 5 is the next Friday at the same Eastern time', () => {
    inEachZone(() => {
      // Friday 2027-01-15 15:00 EST.
      expect(addBusinessDays(at('2027-01-15T20:00:00.000Z'), 5).toISOString()).toBe(
        '2027-01-22T20:00:00.000Z',
      );
      // Friday 22:30 EST is already Saturday in UTC; plus 1 is Monday 22:30 EST.
      expect(addBusinessDays(at('2027-01-16T03:30:00.000Z'), 1).toISOString()).toBe(
        '2027-01-19T03:30:00.000Z',
      );
      // Seconds and milliseconds are kept.
      expect(addBusinessDays(at('2027-01-15T20:00:12.345Z'), 5).toISOString()).toBe(
        '2027-01-22T20:00:12.345Z',
      );
    });
  });

  it('a Saturday start counts from Monday', () => {
    inEachZone(() => {
      // Saturday 2027-01-16 10:00 EST.
      expect(addBusinessDays(at('2027-01-16T15:00:00.000Z'), 1).toISOString()).toBe(
        '2027-01-18T15:00:00.000Z',
      );
      expect(addBusinessDays(at('2027-01-16T15:00:00.000Z'), 5).toISOString()).toBe(
        '2027-01-22T15:00:00.000Z',
      );
      // Sunday 2027-01-17 10:00 EST likewise.
      expect(addBusinessDays(at('2027-01-17T15:00:00.000Z'), 1).toISOString()).toBe(
        '2027-01-18T15:00:00.000Z',
      );
    });
  });

  it('n = 0 returns the same instant', () => {
    inEachZone(() => {
      const saturday = at('2027-01-16T15:00:00.000Z');
      const result = addBusinessDays(saturday, 0);
      expect(result.toISOString()).toBe(saturday.toISOString());
      expect(result).not.toBe(saturday);
    });
  });

  it('across the spring daylight change the Eastern time of day is kept', () => {
    inEachZone(() => {
      // Friday 2027-03-12 15:00 EST (UTC-5); the clocks go forward on Sunday 2027-03-14.
      expect(addBusinessDays(at('2027-03-12T20:00:00.000Z'), 5).toISOString()).toBe(
        '2027-03-19T19:00:00.000Z',
      );
      // And back in the autumn: Friday 2027-11-05 15:00 EDT, clocks back on Sunday 2027-11-07.
      expect(addBusinessDays(at('2027-11-05T19:00:00.000Z'), 5).toISOString()).toBe(
        '2027-11-12T20:00:00.000Z',
      );
    });
  });

  it('holidays are not skipped', () => {
    inEachZone(() => {
      // Wednesday 2027-11-24 plus 1 is Thursday 2027-11-25, a federal holiday.
      expect(addBusinessDays(at('2027-11-24T17:00:00.000Z'), 1).toISOString()).toBe(
        '2027-11-25T17:00:00.000Z',
      );
      // Friday 2027-01-15 plus 1 is Monday 2027-01-18, a federal holiday.
      expect(addBusinessDays(at('2027-01-15T17:00:00.000Z'), 1).toISOString()).toBe(
        '2027-01-18T17:00:00.000Z',
      );
    });
  });

  it('a negative or fractional count and an invalid instant are refused', () => {
    expect(() => addBusinessDays(at('2027-01-15T17:00:00.000Z'), -1)).toThrow(RangeError);
    expect(() => addBusinessDays(at('2027-01-15T17:00:00.000Z'), 1.5)).toThrow(RangeError);
    expect(() => addBusinessDays(new Date(Number.NaN), 1)).toThrow(RangeError);
  });
});
