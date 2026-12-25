// Small-donor money (D-1117): money from donors who gave $200 or less in total. One definition for
// the Funding section and the office page.
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import { shareBp } from './category-shares.ts';
import { SMALL_DONOR_FEW_PEOPLE_CENTS, SMALL_DONOR_LIMIT_CENTS } from './constants.ts';

const FEDERAL = 'federal';

/** The stored figures of a period, as money_person_cycles holds them. */
export type SmallDonorInput = {
  scope: string;
  individualItemisedCents: number | null;
  individualUnitemisedCents: number | null;
  smallDonorCents: number | null;
  itemisationThresholdCents: number | null;
};

export type SmallDonorFigures = {
  cents: number;
  /** The money from individuals the share is of; null when the stored rows do not hold all of it. */
  baseCents: number | null;
  shareBp: number | null;
};

/**
 * Small-donor money as it may be shown: null when it may come from fewer than five people (INV-75).
 * The federal unitemised figure is the same money, so every line that prints it goes through here.
 */
export function shownSmallDonorCents(cents: number | null): number | null {
  return cents === 0 || (cents !== null && cents > SMALL_DONOR_FEW_PEOPLE_CENTS) ? cents : null;
}

/** A federal campaign's small-donor money: the unitemised figure as reported, nothing added. */
export function federalSmallDonorCents(
  i: Pick<SmallDonorInput, 'scope' | 'individualUnitemisedCents'>,
): number | null {
  return i.scope === FEDERAL ? shownSmallDonorCents(i.individualUnitemisedCents) : null;
}

/**
 * All the money from individuals. A state's total counts itemised gifts only, so it is the whole
 * only where the unitemised figure is stored too, or where the law has every gift itemised.
 */
function individualsCents(i: SmallDonorInput): number | null {
  if (i.individualItemisedCents === null) {
    return null;
  }
  if (i.individualUnitemisedCents !== null) {
    return i.individualItemisedCents + i.individualUnitemisedCents;
  }
  return i.scope !== FEDERAL && i.itemisationThresholdCents === 0
    ? i.individualItemisedCents
    : null;
}

/** The period's small-donor money and its share of the money from individuals; null when not known. */
export function smallDonorFigures(i: SmallDonorInput): SmallDonorFigures | null {
  const cents =
    i.scope === FEDERAL ? federalSmallDonorCents(i) : shownSmallDonorCents(i.smallDonorCents);
  if (cents === null) {
    return null;
  }
  const base = individualsCents(i);
  if (base === null || base <= 0 || cents > base) {
    return { cents, baseCents: null, shareBp: null };
  }
  return { cents, baseCents: base, shareBp: shareBp(cents, base) };
}

/** The figures' line, with the share and its base only when both are known. */
export function smallDonorLine(f: SmallDonorFigures): RenderedLine {
  const values = { amountCents: f.cents, limitCents: SMALL_DONOR_LIMIT_CENTS };
  return f.baseCents === null || f.shareBp === null
    ? line('money.small_donors', values)
    : line('money.small_donors_share', {
        ...values,
        shareBp: f.shareBp,
        baseCents: f.baseCents,
      });
}
