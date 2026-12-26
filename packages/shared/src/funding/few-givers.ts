// The five rule over the figures of one period (INV-75): a total stands beside its parts, so a part
// that may come from fewer than five people is left out together with other parts, or joined with one.
import { OTHER_INCOME_MARGIN_CENTS } from './constants.ts';
import { shownSmallDonorCents } from './small-donors.ts';
import { mayBeFewGivers, mayCountPeople } from './small-group.ts';

/** The figures of a period the rule reads, as money_person_cycles holds them; a read may select fewer. */
export type PeriodFigures = {
  scope: string;
  cycle: number;
  electionsInCycle?: number | null;
  totalReceiptsCents: number | null;
  committeeMoneyCents?: number | null;
  typeBreakdown: unknown;
  individualItemisedCents: number | null;
  individualUnitemisedCents: number | null;
  candidateContributionsCents: number | null;
  candidateLoansCents: number | null;
  giftDonorCount?: number | null;
};

/** What is stored of the people who made a period's itemised gifts: fewer than five, no count, or nothing. */
export type CountedGivers = 'few' | 'not_counted' | null;

/**
 * What of a period is left out: nothing, the itemised gifts of individuals, all the money from
 * individuals, or that and the candidate's own. The committees' money is never left out: whoever
 * takes the listed committees from the total has the same figure (D-1146).
 */
export type FewGivers = 'none' | 'itemised' | 'individuals' | 'individuals_and_own';

function committeeCents(p: PeriodFigures): number | null {
  if (p.committeeMoneyCents !== undefined) {
    return p.committeeMoneyCents;
  }
  if (!Array.isArray(p.typeBreakdown)) {
    return null;
  }
  return (p.typeBreakdown as Array<{ cents?: unknown } | null>).reduce(
    (sum, entry) => sum + (typeof entry?.cents === 'number' ? entry.cents : 0),
    0,
  );
}

/**
 * True when a period holds next to nothing beside its known parts: other income up to $500, or up to
 * a tenth of `hiddenCents`, counts as none (D-1146). With a part that is not known it is false.
 */
function onlyIndividualsLeft(p: PeriodFigures, hiddenCents: number): boolean {
  const committees = committeeCents(p);
  if (p.totalReceiptsCents === null || committees === null) {
    return false;
  }
  const otherIncome =
    p.totalReceiptsCents -
    committees -
    (p.candidateContributionsCents ?? 0) -
    (p.candidateLoansCents ?? 0) -
    (p.individualItemisedCents ?? 0) -
    (p.individualUnitemisedCents ?? 0);
  return otherIncome <= Math.max(OTHER_INCOME_MARGIN_CENTS, Math.floor(hiddenCents / 10));
}

/**
 * Whether the period's itemised gifts are of fewer than five people. Where the source gives no count,
 * five donors of the gift figures prove otherwise, and so does more money than four people may give.
 */
function fewContributors(p: PeriodFigures, itemisedCents: number, counted: CountedGivers): boolean {
  if (itemisedCents <= 0 || counted === null) {
    return false;
  }
  return (
    counted === 'few' ||
    (!mayCountPeople(p.giftDonorCount ?? 0) &&
      mayBeFewGivers({
        scope: p.scope,
        cents: itemisedCents,
        cycle: p.cycle,
        electionsInCycle: p.electionsInCycle ?? null,
      }))
  );
}

/**
 * What a period leaves out. Itemised gifts of fewer than five people are not given. When next to
 * nothing else came in beside the parts, the small-donor money goes with them, and so does the
 * candidate's own money unless the small donors are five people. Small-donor money that may itself
 * come from fewer than five people, and is all that is left of the total, is joined with the itemised
 * gifts: neither is given apart.
 */
export function fewGiversOf(p: PeriodFigures, counted: CountedGivers): FewGivers {
  const itemised = p.individualItemisedCents ?? 0;
  const small = p.individualUnitemisedCents ?? 0;
  const smallHidden = small > 0 && shownSmallDonorCents(small) === null;
  if (fewContributors(p, itemised, counted)) {
    if (!onlyIndividualsLeft(p, itemised)) {
      return 'itemised';
    }
    return small > 0 && !smallHidden ? 'individuals' : 'individuals_and_own';
  }
  return smallHidden && onlyIndividualsLeft(p, small) ? 'individuals' : 'none';
}

const ITEMISED = [
  'individualItemisedCents',
  'giftDonorCount',
  'giftCount',
  'giftCents',
  'giftMedianCents',
  'giftThrough',
  'placeBaseCents',
  'homeStateCents',
  'homeDistrictCents',
  'districtUnsureCents',
  'placeGiftCount',
  'placeMinDonors',
] as const;
const INDIVIDUALS = [...ITEMISED, 'individualUnitemisedCents'] as const;
const INDIVIDUALS_AND_OWN = [
  ...INDIVIDUALS,
  'candidateContributionsCents',
  'candidateLoansCents',
] as const;

const LEFT_OUT: Readonly<Record<FewGivers, readonly string[]>> = {
  none: [],
  itemised: ITEMISED,
  individuals: INDIVIDUALS,
  individuals_and_own: INDIVIDUALS_AND_OWN,
};

/** The period with the figures of `few` set to null: not given, never zero. */
export function withoutFewGivers<T extends object>(period: T, few: FewGivers): T {
  return {
    ...period,
    ...Object.fromEntries(
      LEFT_OUT[few].filter((name) => name in period).map((name) => [name, null]),
    ),
  };
}
