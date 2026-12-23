import { describe, expect, it } from 'vitest';
import { boundHolds, compareRanked, floorOf, isAfterCursor } from './bound-scan.ts';
import type { ScanRow } from './bound-scan.ts';

// Fixture ids in byte order.
const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const C = '00000000-0000-7000-8000-00000000000c';

function rows(...pairs: Array<[string, number | null]>): ScanRow[] {
  return pairs.map(([id, key]) => ({ id, key }));
}

describe('compareRanked', () => {
  it('puts nulls last and breaks ties by id', () => {
    const sorted = rows([C, null], [B, 10], [A, null], [C, 10], [A, 40], [B, 0.5]).sort(
      compareRanked,
    );
    expect(sorted).toEqual(rows([A, 40], [B, 10], [C, 10], [B, 0.5], [A, null], [C, null]));
    expect(compareRanked({ id: A, key: 1 }, { id: A, key: 1 })).toBe(0);
  });
});

describe('isAfterCursor', () => {
  it("follows step 5's rule for a number", () => {
    const cursor = { k: 10, id: B };
    expect(isAfterCursor({ id: A, key: 9.99 }, cursor)).toBe(true);
    expect(isAfterCursor({ id: C, key: 10 }, cursor)).toBe(true);
    expect(isAfterCursor({ id: B, key: 10 }, cursor)).toBe(false);
    expect(isAfterCursor({ id: A, key: 10 }, cursor)).toBe(false);
    expect(isAfterCursor({ id: C, key: 10.01 }, cursor)).toBe(false);
    expect(isAfterCursor({ id: A, key: null }, cursor)).toBe(true);
  });

  it("follows step 5's rule for a null key", () => {
    const cursor = { k: null, id: B };
    expect(isAfterCursor({ id: C, key: null }, cursor)).toBe(true);
    expect(isAfterCursor({ id: A, key: null }, cursor)).toBe(false);
    expect(isAfterCursor({ id: B, key: null }, cursor)).toBe(false);
    expect(isAfterCursor({ id: C, key: 0 }, cursor)).toBe(false);
  });

  it('keeps every row with no cursor', () => {
    expect(isAfterCursor({ id: A, key: null }, null)).toBe(true);
    expect(isAfterCursor({ id: A, key: 3 }, null)).toBe(true);
  });
});

describe('floorOf', () => {
  it('is the (limit + 1)th key, and null with fewer rows or a null key', () => {
    const found = rows([C, 30], [A, 50], [B, 40]);
    expect(floorOf(found, 1)).toBe(40);
    expect(floorOf(found, 2)).toBe(30);
    expect(floorOf(found, 3)).toBeNull();
    expect(floorOf(rows([A, 50], [B, null]), 1)).toBeNull();
  });
});

describe('boundHolds', () => {
  const found = rows([A, 50], [B, 40], [C, 30]);

  it('is false with limit rows', () => {
    expect(boundHolds(found, 3, [])).toBe(false);
    expect(boundHolds(found.slice(0, 2), 2, [10])).toBe(false);
  });

  it('is false when the (limit + 1)th key equals the largest unread bound', () => {
    expect(boundHolds(found, 2, [30, 5])).toBe(false);
    expect(boundHolds(found, 2, [10, 31])).toBe(false);
  });

  it('is true when it is strictly above', () => {
    expect(boundHolds(found, 2, [29.999, 5])).toBe(true);
    // In any order: the (limit + 1)th key is read after sorting.
    expect(boundHolds(rows([C, 30], [A, 50], [B, 40]), 1, [39])).toBe(true);
    expect(boundHolds(found, 2, [])).toBe(true);
  });

  it('a null (limit + 1)th key holds only when nothing is unread', () => {
    const withNull = rows([A, 50], [B, null]);
    expect(boundHolds(withNull, 1, [])).toBe(true);
    expect(boundHolds(withNull, 1, [0])).toBe(false);
  });
});
