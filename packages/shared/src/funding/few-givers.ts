// The five rule over the figures of one period (INV-75): a total stands beside its parts, so a part
// that may come from fewer than five people is left out together with other parts, or joined with one.
import { shownSmallDonorCents } from './small-donors.ts';

/** The figures of a period the rule reads, as money_person_cycles holds them; a read may select fewer. */
export type PeriodFigures = {
  totalReceiptsCents: number | null;
  committeeMoneyCents?: number | null;
  typeBreakdown: unknown;
  individualItemisedCents: number | null;
  individualUnitemisedCents: number | null;
  candidateContributionsCents: number | null;
  candidateLoansCents: number | null;
};

/**
 * What of a period is left out: nothing, the itemised gifts of individuals, all the money from
 * individuals, or every part of the total.
 */
export type FewGivers = 'none' | 'itemised' | 'individuals' | 'parts';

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
 * True when the total less its other parts is the money from individuals and nothing else. A part that
 * is not known leaves a rest that is not known either.
 */
function onlyIndividualsLeft(p: PeriodFigures): boolean {
  const committees = committeeCents(p);
  if (p.totalReceiptsCents === null || committees === null) {
    return false;
  }
  const rest =
    p.totalReceiptsCents -
    committees -
    (p.candidateContributionsCents ?? 0) -
    (p.candidateLoansCents ?? 0);
  return rest <= (p.individualItemisedCents ?? 0) + (p.individualUnitemisedCents ?? 0);
}

/**
 * What a period leaves out. `fewContributors` is the stored finding that fewer than five people made
 * its itemised gifts: those gifts are not given. When nothing else came in beside the parts, the
 * small-donor money goes with them, and so do the other parts unless that money covers five people.
 * Small-donor money that may itself come from fewer than five people, and is all that is left of the
 * total, is joined with the itemised gifts: neither is given apart.
 */
export function fewGiversOf(p: PeriodFigures, fewContributors: boolean): FewGivers {
  const small = p.individualUnitemisedCents ?? 0;
  const smallHidden = small > 0 && shownSmallDonorCents(small) === null;
  if (fewContributors && (p.individualItemisedCents ?? 0) > 0) {
    if (!onlyIndividualsLeft(p)) {
      return 'itemised';
    }
    return small > 0 && !smallHidden ? 'individuals' : 'parts';
  }
  return smallHidden && onlyIndividualsLeft(p) ? 'individuals' : 'none';
}

const ITEMISED = [
  'individualItemisedCents',
  'giftDonorCount',
  'giftCount',
  'giftCents',
  'giftMedianCents',
  'giftThrough',
] as const;
const INDIVIDUALS = [...ITEMISED, 'individualUnitemisedCents'] as const;
const PARTS = [
  ...INDIVIDUALS,
  'committeeMoneyCents',
  'typeBreakdown',
  'candidateContributionsCents',
  'candidateLoansCents',
] as const;

const LEFT_OUT: Readonly<Record<FewGivers, readonly string[]>> = {
  none: [],
  itemised: ITEMISED,
  individuals: INDIVIDUALS,
  parts: PARTS,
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
