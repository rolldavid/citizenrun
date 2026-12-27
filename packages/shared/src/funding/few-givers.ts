// The five rule over the figures of one period (INV-75): a total stands beside its parts, so a part
// that may come from fewer than five people is left out together with other parts, or joined with one.
import { OTHER_INCOME_MARGIN_CENTS } from './constants.ts';
import { shownSmallDonorCents } from './small-donors.ts';
import { giftFigures } from './gift-figures.ts';
import type { GiftFiguresInput } from './gift-figures.ts';
import { mayBeFewGivers, mayCountPeople, partFewGivers } from './small-group.ts';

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

/** What the parts of a period beside the itemised gifts leave of its total; null with one not known. */
function leftForItemised(p: PeriodFigures): number | null {
  const committees = committeeCents(p);
  return p.totalReceiptsCents === null || committees === null
    ? null
    : p.totalReceiptsCents -
        committees -
        (p.candidateContributionsCents ?? 0) -
        (p.candidateLoansCents ?? 0) -
        (p.individualUnitemisedCents ?? 0);
}

/**
 * Whether the sum of a period's named gifts, added up from the filings, may stand in an answer. The
 * period has other sums of the same gifts, each read on its own day: the campaign's own summary, or
 * what its total leaves for them, and the sum behind the gift figures, which is their count times
 * their average. Where the sum differs from one of them by what a few people may have given, it may
 * not, and nor may an amount of one group, whose share would give the sum back.
 */
export function namedGiftsSumShown(
  p: PeriodFigures & GiftFiguresInput,
  sums: { baseCents: number; secondSourceCents: number | null },
): boolean {
  const others = [
    p.individualItemisedCents ?? leftForItemised(p),
    sums.secondSourceCents,
    giftFigures(p) === null ? null : p.giftCents,
  ];
  return !others.some(
    (cents) =>
      cents !== null &&
      partFewGivers(
        { scope: p.scope, cycle: p.cycle, electionsInCycle: p.electionsInCycle },
        sums.baseCents,
        cents,
      ),
  );
}

/**
 * Whether a period's answer may give what platforms and committees passed on to the campaign. Both are
 * parts of the named gifts, from the same filings: the named gifts less them are what was given with
 * nobody between, maybe by a few people. The platforms' sums go first; the committees' amounts go too
 * where they alone would leave it, and where the named gifts are themselves a few people's.
 */
export function passedOnShown(
  p: PeriodFigures & GiftFiguresInput,
  few: FewGivers,
  sums: {
    platformCents: number;
    earmarkedCents: number;
    /** The sum of the listed gifts where the answer gives it. */
    listedCents: number | null;
    /** True where the source says the named gifts are of fewer than five people, or gives no count. */
    giversWithheld: boolean;
  },
): { platforms: boolean; earmarked: boolean } {
  const itemised = p.individualItemisedCents ?? leftForItemised(p);
  const named = [itemised, giftFigures(p) === null ? null : p.giftCents, sums.listedCents];
  const parts = (passedOnCents: number): boolean =>
    passedOnCents > 0 &&
    (named.some((cents) => cents !== null && partFewGivers(p, cents, passedOnCents)) ||
      // More than the itemised gifts: small gifts were passed on too, so what is left of both counts.
      (itemised !== null &&
        passedOnCents > itemised &&
        partFewGivers(p, itemised + (p.individualUnitemisedCents ?? 0), passedOnCents)));
  if (few !== 'none' && sums.giversWithheld) {
    return { platforms: false, earmarked: false };
  }
  const platforms = sums.platformCents > 0 && !parts(sums.platformCents + sums.earmarkedCents);
  // With the platforms' sums shown beside them, what the two leave was tested already.
  return { platforms, earmarked: platforms || !parts(sums.earmarkedCents) };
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
