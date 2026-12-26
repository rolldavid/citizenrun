// L-money-small-group: the five rule and the lawful-maximum test.
import {
  INDIVIDUAL_LIMIT_CENTS_BY_CYCLE,
  LAWFUL_MAXIMUM_PEOPLE,
  SMALL_GROUP_MIN,
  STATE_FEW_GIVERS_CENTS,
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
  const limit = INDIVIDUAL_LIMIT_CENTS_BY_CYCLE[r.cycle];
  if (limit === undefined || r.electionsInCycle === null || r.amountNetCents === null) {
    // A test that cannot be run never prints an amount.
    return true;
  }
  // Integers throughout: at most 4 x 350,000 x 4.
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

/** True when a count of people may be printed. */
export function mayCountPeople(n: number): boolean {
  return n >= SMALL_GROUP_MIN;
}
