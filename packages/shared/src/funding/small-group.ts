// L-money-small-group: the five rule and the lawful-maximum test.
import {
  INDIVIDUAL_LIMIT_CENTS_BY_CYCLE,
  LAWFUL_MAXIMUM_PEOPLE,
  SMALL_GROUP_MIN,
  STATE_FEW_GIVERS_CENTS,
  individualSmallGroupLimitCents,
} from './constants.ts';

export { INDIVIDUAL_LIMIT_CENTS_BY_CYCLE, LAWFUL_MAXIMUM_PEOPLE, SMALL_GROUP_MIN };

/** True when an earmarked row must print no amount and no count. */
export function isSmallGroup(r: {
  countKind: 'contributions' | 'none';
  count: number | null;
  amountNetCents: number | null;
  cycle: number;
  electionsInCycle: number | null;
}): boolean {
  if (r.countKind === 'contributions') {
    return r.count === null || r.count < SMALL_GROUP_MIN;
  }
  const limit = individualSmallGroupLimitCents(r.cycle);
  if (limit === undefined || r.electionsInCycle === null || r.amountNetCents === null) {
    // A test that cannot be run never prints an amount.
    return true;
  }
  // Integers throughout: at most 4 x 400,000 x 4.
  const lawfulMaximum = LAWFUL_MAXIMUM_PEOPLE * limit * r.electionsInCycle;
  return r.amountNetCents <= lawfulMaximum;
}

/** Whether an amount of a period with no count of its givers may come from fewer than five people. */
export function mayBeFewGivers(r: {
  scope: string;
  cents: number;
  cycle: number;
  electionsInCycle: number | null;
}): boolean {
  return r.scope === 'federal'
    ? isSmallGroup({
        countKind: 'none',
        count: null,
        amountNetCents: r.cents,
        cycle: r.cycle,
        electionsInCycle: r.electionsInCycle,
      })
    : r.cents <= STATE_FEW_GIVERS_CENTS;
}

/** The most elections a person has in one cycle, as money_person_cycles holds them. */
const MOST_ELECTIONS = 4;
const NEWEST_LIMIT_CYCLE = Math.max(...Object.keys(INDIVIDUAL_LIMIT_CENTS_BY_CYCLE).map(Number));

/**
 * Whether two sums of one period's gifts, taken from each other, leave what a few people may have
 * given. An unknown number of elections counts as the most there can be; a cycle without a
 * published limit uses its safe upper privacy bound when configured, else the newest known limit:
 * the most four people may give stays an amount, never everything.
 */
export function partFewGivers(
  period: { scope: string; cycle: number; electionsInCycle: number | null },
  aCents: number,
  bCents: number,
): boolean {
  const cents = Math.abs(aCents - bCents);
  return (
    cents > 0 &&
    mayBeFewGivers({
      scope: period.scope,
      cents,
      cycle:
        individualSmallGroupLimitCents(period.cycle) === undefined
          ? NEWEST_LIMIT_CYCLE
          : period.cycle,
      electionsInCycle: period.electionsInCycle ?? MOST_ELECTIONS,
    })
  );
}

/** True when a count of people may be printed. */
export function mayCountPeople(n: number): boolean {
  return n >= SMALL_GROUP_MIN;
}
