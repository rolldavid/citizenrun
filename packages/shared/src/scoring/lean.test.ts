import { describe, expect, it } from 'vitest';
import { combineLean } from './lean.ts';

describe('combineLean', () => {
  it.each([
    ['L1', 6000, 4000, [{ weight: 1, margin2020: 0.1, margin2024: 0.04 }], 17.0],
    [
      'L2',
      4500,
      5500,
      [
        { weight: 0.75, margin2020: 0.3, margin2024: 0.22 },
        { weight: 0.25, margin2020: -0.1, margin2024: -0.08 },
      ],
      -12.75,
    ],
    ['L4', 5000, 5000, [{ weight: 1, margin2020: 0, margin2024: 0 }], 0],
    ['L5', 3000, 7000, [{ weight: 1, margin2020: -0.3, margin2024: -0.36 }], -43.0],
    [
      'L6',
      5200,
      4800,
      [
        { weight: 0.5, margin2020: 0.0, margin2024: 0.1 },
        { weight: 0.5, margin2020: 0.2, margin2024: 0.1 },
      ],
      4.0,
    ],
    ['L7', 1, 0, [{ weight: 1, margin2020: 0.9, margin2024: 0.95 }], 100.0],
  ] as const)('row %s', (_id, dem, rep, counties, expected) => {
    expect(combineLean(dem, rep, counties)).toBe(expected);
  });

  it('L3: returns null when 2020 has no two-party votes', () => {
    expect(combineLean(0, 0, [{ weight: 1, margin2020: 0.1, margin2024: 0.2 }])).toBeNull();
    expect(combineLean(0, 0, [])).toBeNull();
  });

  it('L8: county weights that do not sum to 1 are refused', () => {
    expect(() =>
      combineLean(6000, 4000, [
        { weight: 0.6, margin2020: 0, margin2024: 0 },
        { weight: 0.3, margin2020: 0, margin2024: 0 },
      ]),
    ).toThrow(RangeError);
    expect(() => combineLean(6000, 4000, [])).toThrow(RangeError);
  });

  it('a lean past -100 points is clamped', () => {
    expect(combineLean(0, 1, [{ weight: 1, margin2020: -0.9, margin2024: -0.95 }])).toBe(-100);
  });
});
