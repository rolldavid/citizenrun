import { describe, expect, it } from 'vitest';
import { impactLevel } from './impact-level.ts';

describe('impactLevel', () => {
  it.each([
    ['I1', 72.0, 'high'],
    ['I3', 0, 'low'],
    ['I6', 26.249999999999993, 'medium'],
    ['I8', 25.479999999999997, 'medium'],
    ['I10', 50.03688977758865, 'medium'],
    ['I11', 50.50139045771098, 'high'],
  ] as const)('row %s reads its rounded value', (_id, value, expected) => {
    expect(impactLevel(value)).toBe(expected);
  });

  it('returns null when impact is not known', () => {
    expect(impactLevel(null)).toBeNull();
  });

  it.each([
    ['exactly 50 is medium', 50, 'medium'],
    ['50.000001 is medium (rounds to 50)', 50.000001, 'medium'],
    ['50.5 is high (rounds to 51)', 50.5, 'high'],
    ['exactly 25 is medium', 25, 'medium'],
    ['24.999999 is medium (rounds to 25)', 24.999999, 'medium'],
    ['24.49 is low', 24.49, 'low'],
  ] as const)('%s', (_name, value, expected) => {
    expect(impactLevel(value)).toBe(expected);
  });
});
