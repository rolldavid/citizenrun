import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  FecDateError,
  cycleEnd,
  cycleOfDate,
  cycleOfYear,
  cycleStart,
  isClosedCycle,
  parseFecDate,
} from './period.ts';

describe.each(['UTC', 'America/Los_Angeles'])('periods under TZ=%s', (zone) => {
  beforeAll(() => {
    vi.stubEnv('TZ', zone);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['01152026', 'MMDDYYYY', '2026-01-15'],
    ['2026-01-15', 'YYYY-MM-DD', '2026-01-15'],
    ['01/15/2026', 'MM/DD/YYYY', '2026-01-15'],
    ['15-JAN-26', 'DD-MON-YY', '2026-01-15'],
    ['29-feb-24', 'DD-MON-YY', '2024-02-29'],
    ['12312026', 'MMDDYYYY', '2026-12-31'],
    ['01012027', 'MMDDYYYY', '2027-01-01'],
  ] as const)('%s as %s is %s', (text, format, iso) => {
    expect(parseFecDate(text, format)).toBe(iso);
  });

  it('an empty field is null', () => {
    expect(parseFecDate('', 'MMDDYYYY')).toBeNull();
    expect(parseFecDate('  ', 'DD-MON-YY')).toBeNull();
  });

  it.each([
    ['02302026', 'MMDDYYYY'],
    ['13012026', 'MMDDYYYY'],
    ['2025-02-29', 'YYYY-MM-DD'],
    ['00/10/2026', 'MM/DD/YYYY'],
    ['31-ABC-26', 'DD-MON-YY'],
    ['31-APR-26', 'DD-MON-YY'],
    ['2026-01-15', 'MMDDYYYY'],
  ] as const)('the impossible date %s as %s throws', (text, format) => {
    expect(() => parseFecDate(text, format)).toThrow(FecDateError);
  });

  it('cycleOfDate gives the even year that ends the period', () => {
    expect(cycleOfDate('2025-03-01')).toBe(2026);
    expect(cycleOfDate('2026-12-31')).toBe(2026);
    expect(cycleOfDate('2027-01-01')).toBe(2028);
    expect(cycleOfDate('2025-01-01')).toBe(2026);
  });

  it('cycleStart, cycleEnd, cycleOfYear and isClosedCycle', () => {
    expect(cycleStart(2026)).toBe('2025-01-01');
    expect(cycleEnd(2026)).toBe('2026-12-31');
    expect(cycleOfYear(2025)).toBe(2026);
    expect(cycleOfYear(2026)).toBe(2026);
    expect(isClosedCycle(2024, 2026)).toBe(true);
    expect(isClosedCycle(2026, 2026)).toBe(false);
    expect(isClosedCycle(2028, 2026)).toBe(false);
    expect(() => cycleStart(2025)).toThrow(RangeError);
  });
});
