import { describe, expect, it } from 'vitest';
import { INDIVIDUAL_LIMIT_CENTS_BY_CYCLE, isSmallGroup, mayCountPeople } from './small-group.ts';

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

  it('a cycle with no limit is small', () => {
    expect(uncounted(99_000_000, 2022, 2)).toBe(true);
  });

  it('unknown elections are small', () => {
    expect(uncounted(99_000_000, 2026, null)).toBe(true);
  });

  it('an unknown amount is small', () => {
    expect(uncounted(null, 2026, 2)).toBe(true);
  });
});

describe('mayCountPeople', () => {
  it('is false for 4 and true for 5', () => {
    expect(mayCountPeople(4)).toBe(false);
    expect(mayCountPeople(5)).toBe(true);
  });
});
