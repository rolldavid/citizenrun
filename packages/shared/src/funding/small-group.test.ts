import { describe, expect, it } from 'vitest';
import {
  INDIVIDUAL_LIMIT_CENTS_BY_CYCLE,
  isSmallGroup,
  mayCountPeople,
  partFewGivers,
} from './small-group.ts';

const counted = (count: number | null) =>
  isSmallGroup({
    countKind: 'contributions',
    count,
    amountNetCents: 5_000_000,
    cycle: 2026,
    electionsInCycle: 2,
  });

const uncounted = (
  amountNetCents: number | null,
  cycle: number,
  electionsInCycle: number | null,
): boolean =>
  isSmallGroup({ countKind: 'none', count: null, amountNetCents, cycle, electionsInCycle });

describe('isSmallGroup', () => {
  it('four contributions are small, five are not', () => {
    expect(counted(4)).toBe(true);
    expect(counted(5)).toBe(false);
    expect(counted(null)).toBe(true);
  });

  it('no count: a row above the lawful maximum prints', () => {
    // 2,824,000 > 4 x 350,000 x 2 = 2,800,000
    expect(uncounted(2_824_000, 2026, 2)).toBe(false);
  });

  it('no count: exactly the lawful maximum is small', () => {
    expect(uncounted(2_800_000, 2026, 2)).toBe(true);
  });

  it('three elections raise the bar', () => {
    expect(uncounted(4_200_000, 2026, 3)).toBe(true);
    expect(uncounted(4_200_001, 2026, 3)).toBe(false);
  });

  it('the 2023-24 limit applies to 2024 rows', () => {
    const limit = INDIVIDUAL_LIMIT_CENTS_BY_CYCLE[2024];
    expect(limit).toBe(330_000);
    const bar = 4 * (limit ?? 0) * 2;
    expect(bar).toBe(2_640_000);
    expect(uncounted(bar, 2024, 2)).toBe(true);
    expect(uncounted(bar + 1, 2024, 2)).toBe(false);
  });

  it('2022: a row with no count and $23,200.00 over two elections is small; $23,200.01 is not', () => {
    // 4 x 290,000 x 2 = 2,320,000
    expect(uncounted(2_320_000, 2022, 2)).toBe(true);
    expect(uncounted(2_320_001, 2022, 2)).toBe(false);
  });

  it('2022 with a runoff: $34,800.00 is small and $34,800.01 is not', () => {
    // A primary, a runoff and a general: 4 x 290,000 x 3 = 3,480,000
    expect(uncounted(3_480_000, 2022, 3)).toBe(true);
    expect(uncounted(3_480_001, 2022, 3)).toBe(false);
  });

  it('the table holds 2018 to 2026', () => {
    expect(INDIVIDUAL_LIMIT_CENTS_BY_CYCLE).toEqual({
      2018: 270_000,
      2020: 280_000,
      2022: 290_000,
      2024: 330_000,
      2026: 350_000,
    });
  });

  it('2028 uses the $4,000 safe upper ceiling for small-group suppression before official publication', () => {
    // 4 x 400,000 x 2 = 3,200,000
    expect(uncounted(3_200_000, 2028, 2)).toBe(true);
    expect(uncounted(3_200_001, 2028, 2)).toBe(false);
    // 4 x 400,000 x 3 = 4,800,000
    expect(uncounted(4_800_000, 2028, 3)).toBe(true);
    expect(uncounted(4_800_001, 2028, 3)).toBe(false);
  });

  it('a cycle with no limit is small', () => {
    expect(uncounted(99_000_000, 2016, 2)).toBe(true);
  });

  it('unknown elections are small', () => {
    expect(uncounted(99_000_000, 2026, null)).toBe(true);
  });

  it('an unknown amount is small', () => {
    expect(uncounted(null, 2026, 2)).toBe(true);
  });
});

describe('partFewGivers', () => {
  const parts = (cents: number, cycle: number, electionsInCycle: number | null) =>
    partFewGivers({ scope: 'federal', cycle, electionsInCycle }, 150_000_000, 150_000_000 - cents);

  it('an unknown number of elections counts as four', () => {
    // 4 x 350,000 x 4 = 5,600,000
    expect(parts(5_600_000, 2026, null)).toBe(true);
    expect(parts(5_600_001, 2026, null)).toBe(false);
    expect(parts(-5_600_000, 2026, null)).toBe(true);
    // $1.5M itemized, $1.05M passed on.
    expect(parts(45_000_000, 2026, null)).toBe(false);
    expect(parts(0, 2026, null)).toBe(false);
  });

  it('2028 uses its safe upper privacy ceiling before official publication', () => {
    // 4 x 400,000 x 2 = 3,200,000; unknown elections = 4 x 400,000 x 4 = 6,400,000
    expect(parts(3_200_000, 2028, 2)).toBe(true);
    expect(parts(3_200_001, 2028, 2)).toBe(false);
    expect(parts(6_400_000, 2028, null)).toBe(true);
    expect(parts(6_400_001, 2028, null)).toBe(false);
  });

  it('a cycle with no limit uses the newest known one', () => {
    // 4 x 350,000 x 2 = 2,800,000
    expect(parts(2_800_000, 2030, 2)).toBe(true);
    expect(parts(2_800_001, 2030, 2)).toBe(false);
    expect(parts(5_600_000, 2030, null)).toBe(true);
    expect(parts(5_600_001, 2030, null)).toBe(false);
  });

  it('a cycle with a limit keeps its own', () => {
    // 4 x 330,000 x 2 = 2,640,000
    expect(parts(2_640_000, 2024, 2)).toBe(true);
    expect(parts(2_640_001, 2024, 2)).toBe(false);
  });
});

describe('mayCountPeople', () => {
  it('is false for 4 and true for 5', () => {
    expect(mayCountPeople(4)).toBe(false);
    expect(mayCountPeople(5)).toBe(true);
  });
});
