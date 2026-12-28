import { describe, expect, it } from 'vitest';
import { formatMoney, formatWholeMoney } from './money.ts';

const ROWS: readonly (readonly [number, string])[] = [
  [5_290_000, '$52,900'],
  [5_294_100, '$52,941'],
  [3_750, '$37.50'],
  [0, '$0'],
  [30_000, '$300'],
  [5, '$0.05'],
  [17_400_000, '$174,000'],
  [21_176_400, '$211,764'],
];

describe('formatMoney', () => {
  for (const [cents, text] of ROWS) {
    it(`${String(cents)} cents is ${text}`, () => {
      expect(formatMoney(cents, 'en')).toBe(text);
    });
  }

  it('a fraction of a cent is refused', () => {
    expect(() => formatMoney(12.5, 'en')).toThrow(RangeError);
    expect(() => formatMoney(Number.NaN, 'en')).toThrow(RangeError);
  });
});

describe('formatWholeMoney', () => {
  for (const [cents, text] of [
    [913_164, '$9,132'],
    [17_669_403, '$176,694'],
    [100_049, '$1,000'],
    [99_999, '$999.99'],
    [3_750, '$37.50'],
    [5_290_000, '$52,900'],
    [0, '$0'],
  ] as const) {
    it(`${String(cents)} cents is ${text}`, () => {
      expect(formatWholeMoney(cents, 'en')).toBe(text);
    });
  }

  it('a fraction of a cent is refused', () => {
    expect(() => formatWholeMoney(913_164.5, 'en')).toThrow(RangeError);
  });
});
