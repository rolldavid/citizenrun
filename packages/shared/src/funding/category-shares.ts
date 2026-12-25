// L-money-category-shares (D-946): the five rule over a subject's receipts by the givers'
// category, the agreement of the base with the campaign's own summary, and a share in basis
// points. Integer arithmetic only (00 4.2). A cell's bound is the lower bound of its distinct
// contributors, capped at SMALL_GROUP_MIN: the largest capped count any single pass (a bulk
// stream or one filing) saw for it, because the contributors of a union are at least those of
// any one pass. Committees breakdowns (organisations) are not subject to the five rule: their
// caller gives every bound as SMALL_GROUP_MIN.

import { roundDiv } from '../num/rounding.ts';
import { SMALL_GROUP_MIN } from './constants.ts';

/** The tolerance, in basis points of the second source, within which the base agrees with it (D-944). */
export const CATEGORY_BASE_TOLERANCE_BP = 100;

export type CategoryCell = {
  readonly code: string;
  /** The category's donor_categories.sort. */
  readonly sort: number;
  readonly cents: number;
  readonly bound: number;
};

export type CategoryCells = {
  /** The lower bound of the subject's distinct itemised individual contributors. */
  readonly subjectBound: number;
  readonly cells: readonly CategoryCell[];
  readonly notClassified: { readonly cents: number; readonly bound: number };
  /** Every receipt of the giver kind that was read: the cells' and the not-classified cents. */
  readonly baseCents: number;
};

export type PublishedLine = { readonly code: string; readonly cents: number };

export type PublishedBreakdown =
  | {
      readonly withheld: 'few_contributors';
      readonly baseCents: null;
      readonly lines: readonly [];
      readonly smallerCents: null;
      readonly smallerIncludesNotClassified: false;
      readonly notClassifiedCents: null;
    }
  | {
      readonly withheld: null;
      readonly baseCents: number;
      /** One line per published category with money, in `sort` order; never by amount. */
      readonly lines: readonly PublishedLine[];
      /** The categories withheld by the five rule, summed; null when none. */
      readonly smallerCents: number | null;
      readonly smallerIncludesNotClassified: boolean;
      /** Null when it is inside smallerCents. */
      readonly notClassifiedCents: number | null;
    };

const WITHHELD: PublishedBreakdown = {
  withheld: 'few_contributors',
  baseCents: null,
  lines: [],
  smallerCents: null,
  smallerIncludesNotClassified: false,
  notClassifiedCents: null,
};

function assertCount(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${what} must be a non-negative safe integer`);
  }
}

function assertCells(input: CategoryCells): void {
  assertCount(input.subjectBound, 'subjectBound');
  assertCount(input.baseCents, 'baseCents');
  assertCount(input.notClassified.cents, 'notClassified.cents');
  assertCount(input.notClassified.bound, 'notClassified.bound');
  const codes = new Set<string>();
  const sorts = new Set<number>();
  let sum = input.notClassified.cents;
  for (const cell of input.cells) {
    assertCount(cell.cents, `the cents of ${cell.code}`);
    assertCount(cell.bound, `the bound of ${cell.code}`);
    if (!Number.isSafeInteger(cell.sort) || codes.has(cell.code) || sorts.has(cell.sort)) {
      throw new RangeError('each cell has its own code and its own integer sort');
    }
    codes.add(cell.code);
    sorts.add(cell.sort);
    sum += cell.cents;
  }
  if (sum !== input.baseCents) {
    throw new RangeError('the cells and the not-classified cents must sum to baseCents');
  }
}

/** The capped bound: a cell's bound counts up to SMALL_GROUP_MIN only. */
const capped = (bound: number): number => Math.min(bound, SMALL_GROUP_MIN);

/**
 * The five rule (L-money-category-shares): (1) a subject bound below five withholds the subject;
 * (2) categories of bound five or more are published, the rest summed as "smaller categories",
 * whose bound is the largest bound among them; (4) "not classified" below five joins the smaller
 * group; (3) when the smaller group is not empty and its bound is below five, the published
 * category with the fewest cents (ties: the later sort) moves into it, once; (5) when nothing is
 * published and the smaller group's bound is still below five, the subject is withheld. A cell
 * with no cents is no line and no member. Step 4 runs before step 3, so a small not-classified
 * amount is never shown on its own.
 */
export function publishBreakdown(input: CategoryCells): PublishedBreakdown {
  assertCells(input);
  // (1)
  if (input.subjectBound < SMALL_GROUP_MIN) {
    return WITHHELD;
  }
  const withMoney = input.cells.filter((cell) => cell.cents > 0);
  // (2)
  const published = withMoney
    .filter((cell) => capped(cell.bound) >= SMALL_GROUP_MIN)
    .sort((a, b) => a.sort - b.sort);
  const smaller = withMoney.filter((cell) => capped(cell.bound) < SMALL_GROUP_MIN);
  let smallerCents = smaller.reduce((total, cell) => total + cell.cents, 0);
  let smallerBound = smaller.reduce((bound, cell) => Math.max(bound, capped(cell.bound)), 0);
  let smallerMembers = smaller.length;
  // (4)
  const nc = input.notClassified;
  const ncJoins = nc.cents > 0 && capped(nc.bound) < SMALL_GROUP_MIN;
  if (ncJoins) {
    smallerCents += nc.cents;
    smallerBound = Math.max(smallerBound, capped(nc.bound));
    smallerMembers += 1;
  }
  // (3)
  if (smallerMembers > 0 && smallerBound < SMALL_GROUP_MIN && published.length > 0) {
    let at = 0;
    published.forEach((cell, i) => {
      const fewest = published[at];
      if (
        fewest !== undefined &&
        (cell.cents < fewest.cents || (cell.cents === fewest.cents && cell.sort > fewest.sort))
      ) {
        at = i;
      }
    });
    const [moved] = published.splice(at, 1);
    if (moved !== undefined) {
      smallerCents += moved.cents;
      smallerBound = Math.max(smallerBound, capped(moved.bound));
      smallerMembers += 1;
    }
  }
  // (5)
  if (published.length === 0 && smallerMembers > 0 && smallerBound < SMALL_GROUP_MIN) {
    return WITHHELD;
  }
  return {
    withheld: null,
    baseCents: input.baseCents,
    lines: published.map((cell) => ({ code: cell.code, cents: cell.cents })),
    smallerCents: smallerMembers > 0 ? smallerCents : null,
    smallerIncludesNotClassified: ncJoins,
    notClassifiedCents: ncJoins ? null : nc.cents,
  };
}

/**
 * Whether a breakdown's base agrees with the campaign's own summary figure (D-944): `agrees` when
 * `|base - second| * 10000 <= CATEGORY_BASE_TOLERANCE_BP * max(second, 1)`; `no_second_source`
 * when there is no second figure, or no base to compare (a withheld breakdown).
 */
export function agreementOf(
  baseCents: number | null,
  secondSourceCents: number | null,
): 'agrees' | 'conflict' | 'no_second_source' {
  if (baseCents === null || secondSourceCents === null) {
    return 'no_second_source';
  }
  assertCount(baseCents, 'baseCents');
  assertCount(secondSourceCents, 'secondSourceCents');
  return Math.abs(baseCents - secondSourceCents) * 10_000 <=
    CATEGORY_BASE_TOLERANCE_BP * Math.max(secondSourceCents, 1)
    ? 'agrees'
    : 'conflict';
}

const WHOLE_BP = 10_000;

/**
 * cents as a share of baseCents in basis points, rounded half away from zero (L-rounding); 0 for a
 * base of 0. Only nothing is 0 and only the whole base is 10,000: an amount above nothing is at
 * least 1, and one below the base at most 9,999, so a share is never written as none or as all.
 */
export function shareBp(cents: number, baseCents: number): number {
  assertCount(cents, 'cents');
  assertCount(baseCents, 'baseCents');
  if (baseCents === 0) {
    return 0;
  }
  const share = roundDiv(cents * WHOLE_BP, baseCents);
  return cents > 0 && cents < baseCents ? Math.min(Math.max(share, 1), WHOLE_BP - 1) : share;
}
