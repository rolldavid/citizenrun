import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AmountFormatError, parseCents } from './amounts.ts';

describe.each(['UTC', 'America/Los_Angeles'])('parseCents under TZ=%s', (zone) => {
  beforeAll(() => {
    vi.stubEnv('TZ', zone);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['-6', -600],
    ['10.5', 1050],
    ['4.01', 401],
    ['0', 0],
    ['-0.00', 0],
    ['+12', 1200],
    ['807114.06', 80_711_406],
    ['53289529.53', 5_328_952_953],
    ['0.1', 10],
    ['007.50', 750],
  ])('%s is %i cents', (text, cents) => {
    expect(parseCents(text)).toBe(cents);
  });

  it.each(['10.005', '', '1e3', '12,000', ' ', '.', '$5', '1.2.3', 'abc', '-'])(
    '"%s" throws AmountFormatError',
    (text) => {
      expect(() => parseCents(text)).toThrow(AmountFormatError);
    },
  );

  it('never goes through a float', () => {
    // 0.1 + 0.2 in floating point is 0.30000000000000004; the parse is exact.
    expect(parseCents('0.29') + parseCents('0.01')).toBe(30);
    expect(parseCents('1.15')).toBe(115);
    expect(parseCents('4.35')).toBe(435);
  });
});
