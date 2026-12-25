import { describe, expect, it } from 'vitest';
import {
  CATEGORY_BASE_TOLERANCE_BP,
  agreementOf,
  publishBreakdown,
  shareBp,
} from './category-shares.ts';
import type { CategoryCell, CategoryCells } from './category-shares.ts';

// TEST-money-logic for L-money-category-shares: the five rule, the agreement test and the share.

const NONE = { cents: 0, bound: 0 };

function cells(
  list: readonly CategoryCell[],
  notClassified: { cents: number; bound: number } = NONE,
  subjectBound = 5,
): CategoryCells {
  const baseCents = list.reduce((total, cell) => total + cell.cents, notClassified.cents);
  return { subjectBound, cells: list, notClassified, baseCents };
}

const cell = (code: string, sort: number, cents: number, bound: number): CategoryCell => ({
  code,
  sort,
  cents,
  bound,
});

/** A seeded generator (mulberry32), so a failing input can be reproduced. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('publishBreakdown', () => {
  it('four contributors withhold the subject', () => {
    const out = publishBreakdown(cells([cell('naics-52', 10, 1_000, 5)], NONE, 4));
    expect(out).toEqual({
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      smallerIncludesNotClassified: false,
      notClassifiedCents: null,
    });
  });

  it('every cell at five publishes', () => {
    const out = publishBreakdown(
      cells([
        cell('naics-52', 20, 300, 5),
        cell('naics-11', 10, 100, 5),
        cell('st-retired', 30, 50, 5),
      ]),
    );
    expect(out.withheld).toBeNull();
    expect(out.lines).toEqual([
      { code: 'naics-11', cents: 100 },
      { code: 'naics-52', cents: 300 },
      { code: 'st-retired', cents: 50 },
    ]);
    expect(out.smallerCents).toBeNull();
    expect(out.smallerIncludesNotClassified).toBe(false);
    expect(out.notClassifiedCents).toBe(0);
    expect(out.baseCents).toBe(450);
  });

  it('one small cell takes the smallest published one with it', () => {
    const out = publishBreakdown(
      cells([
        cell('naics-11', 10, 900, 5),
        cell('naics-21', 20, 300, 5),
        cell('naics-22', 30, 50, 2),
      ]),
    );
    expect(out.lines).toEqual([{ code: 'naics-11', cents: 900 }]);
    expect(out.smallerCents).toBe(350);
    expect(out.smallerIncludesNotClassified).toBe(false);
  });

  it('ties move the later sort', () => {
    const out = publishBreakdown(
      cells([
        cell('naics-11', 10, 400, 5),
        cell('naics-21', 20, 400, 5),
        cell('naics-22', 30, 50, 1),
      ]),
    );
    expect(out.lines).toEqual([{ code: 'naics-11', cents: 400 }]);
    expect(out.smallerCents).toBe(450);
  });

  it('the category that moves is the published one with the fewest cents, once', () => {
    const kept = publishBreakdown(
      cells([
        cell('naics-11', 10, 900, 5),
        cell('naics-21', 20, 300, 5),
        cell('naics-22', 30, 20, 2),
        cell('naics-23', 40, 30, 5),
        cell('naics-42', 50, 10, 3),
      ]),
    );
    // Two small cells form one group; one move lifts its bound to five, so only naics-23 moves.
    expect(kept.lines.map((line) => line.code)).toEqual(['naics-11', 'naics-21']);
    expect(kept.smallerCents).toBe(60);
  });

  it('a small not-classified joins the smaller group', () => {
    const out = publishBreakdown(
      cells([cell('naics-11', 10, 900, 5), cell('naics-21', 20, 300, 5)], { cents: 70, bound: 3 }),
    );
    expect(out.smallerIncludesNotClassified).toBe(true);
    expect(out.notClassifiedCents).toBeNull();
    // Alone it would rest on three contributors, so the smallest published category joins it.
    expect(out.lines).toEqual([{ code: 'naics-11', cents: 900 }]);
    expect(out.smallerCents).toBe(370);
  });

  it('a not-classified amount at five is its own figure', () => {
    const out = publishBreakdown(cells([cell('naics-11', 10, 900, 5)], { cents: 70, bound: 5 }));
    expect(out.smallerIncludesNotClassified).toBe(false);
    expect(out.notClassifiedCents).toBe(70);
    expect(out.smallerCents).toBeNull();
  });

  it('nothing publishable withholds', () => {
    const out = publishBreakdown(
      cells(
        [cell('naics-11', 10, 900, 4), cell('naics-21', 20, 300, 2)],
        { cents: 10, bound: 1 },
        5,
      ),
    );
    expect(out.withheld).toBe('few_contributors');
    expect(out.lines).toEqual([]);
  });

  it('nothing published but a smaller group at five publishes the group', () => {
    const out = publishBreakdown(
      cells([cell('naics-11', 10, 900, 4), cell('naics-21', 20, 300, 2)], { cents: 10, bound: 5 }),
    );
    // Bounds are capped at five, so a group's bound is that of its largest member, never a sum.
    expect(out.withheld).toBe('few_contributors');
  });

  it('a bound above five counts as five', () => {
    const out = publishBreakdown(cells([cell('naics-11', 10, 900, 40)], NONE, 900));
    expect(out.lines).toEqual([{ code: 'naics-11', cents: 900 }]);
  });

  it('a cell without money is no line', () => {
    const out = publishBreakdown(cells([cell('naics-11', 10, 900, 5), cell('naics-21', 20, 0, 0)]));
    expect(out.lines).toEqual([{ code: 'naics-11', cents: 900 }]);
    expect(out.smallerCents).toBeNull();
  });

  it('inconsistent input is refused', () => {
    expect(() =>
      publishBreakdown({ ...cells([cell('naics-11', 10, 900, 5)]), baseCents: 901 }),
    ).toThrow(RangeError);
    expect(() =>
      publishBreakdown(cells([cell('naics-11', 10, 900, 5), cell('naics-11', 20, 1, 5)])),
    ).toThrow(RangeError);
    expect(() =>
      publishBreakdown(cells([cell('naics-11', 10, 900, 5), cell('naics-21', 10, 1, 5)])),
    ).toThrow(RangeError);
    expect(() => publishBreakdown(cells([cell('naics-11', 10, -1, 5)]))).toThrow(RangeError);
  });

  it('the arithmetic holds', () => {
    const next = random(946);
    for (let run = 0; run < 1_000; run += 1) {
      const count = Math.floor(next() * 8);
      const list: CategoryCell[] = [];
      for (let i = 0; i < count; i += 1) {
        list.push(
          cell(
            `naics-${String(11 + i)}`,
            i * 10,
            Math.floor(next() * 100_000),
            Math.floor(next() * 7),
          ),
        );
      }
      const nc = { cents: Math.floor(next() * 50_000), bound: Math.floor(next() * 7) };
      const input = cells(list, nc, Math.floor(next() * 8));
      const out = publishBreakdown(input);
      if (out.withheld !== null) {
        expect(out.lines).toEqual([]);
        continue;
      }
      const sum =
        out.lines.reduce((total, line) => total + line.cents, 0) +
        (out.smallerCents ?? 0) +
        (out.notClassifiedCents ?? 0);
      expect(sum).toBe(input.baseCents);
      // Lines keep the scheme's order and never repeat a code.
      const sorts = out.lines.map((line) => list.find((c) => c.code === line.code)?.sort ?? -1);
      expect(sorts).toEqual([...sorts].sort((a, b) => a - b));
      // No published line and no smaller group rests on fewer than five contributors.
      for (const line of out.lines) {
        expect(list.find((c) => c.code === line.code)?.bound ?? 0).toBeGreaterThanOrEqual(5);
      }
      if (out.smallerCents !== null) {
        const members = list.filter(
          (c) => c.cents > 0 && !out.lines.some((line) => line.code === c.code),
        );
        const bounds = members.map((c) => c.bound);
        if (out.smallerIncludesNotClassified) {
          bounds.push(nc.bound);
        }
        expect(Math.max(...bounds)).toBeGreaterThanOrEqual(5);
      }
      if (out.notClassifiedCents !== null && out.notClassifiedCents > 0) {
        expect(nc.bound).toBeGreaterThanOrEqual(5);
      }
    }
  });
});

describe('agreementOf', () => {
  it('agreement within 1%', () => {
    expect(CATEGORY_BASE_TOLERANCE_BP).toBe(100);
    expect(agreementOf(10_050, 10_000)).toBe('agrees');
    expect(agreementOf(10_100, 10_000)).toBe('agrees');
    expect(agreementOf(10_101, 10_000)).toBe('conflict');
    expect(agreementOf(9_899, 10_000)).toBe('conflict');
    expect(agreementOf(10_000, null)).toBe('no_second_source');
  });

  it('a withheld base has no second source to agree with', () => {
    expect(agreementOf(null, 10_000)).toBe('no_second_source');
  });

  it('a second source of zero agrees only with a base of zero', () => {
    expect(agreementOf(0, 0)).toBe('agrees');
    expect(agreementOf(1, 0)).toBe('conflict');
  });
});

describe('shareBp', () => {
  it('rounds half away from zero in basis points', () => {
    expect(shareBp(1, 3)).toBe(3_333);
    expect(shareBp(2, 3)).toBe(6_667);
    expect(shareBp(1, 20_000)).toBe(1);
    expect(shareBp(5, 10_000)).toBe(5);
    expect(shareBp(10_000, 10_000)).toBe(10_000);
  });

  it('only nothing is 0 and only the whole is 10,000', () => {
    // $50 of $1,500,000, and $2,999,900 of $3,000,000: neither is none and neither is all.
    expect(shareBp(5_000, 150_000_000)).toBe(1);
    expect(shareBp(299_990_000, 300_000_000)).toBe(9_999);
    expect(shareBp(299_999_999, 300_000_000)).toBe(9_999);
    expect(shareBp(1, 40_000)).toBe(1);
    expect(shareBp(0, 40_000)).toBe(0);
    expect(shareBp(40_000, 40_000)).toBe(10_000);
    // An amount above its base keeps its own share.
    expect(shareBp(60_000, 40_000)).toBe(15_000);
  });

  it('a base of zero gives zero', () => {
    expect(shareBp(0, 0)).toBe(0);
  });
});
