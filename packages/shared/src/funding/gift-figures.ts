// The gift figures of a campaign's period (D-1117): how many donors and itemised gifts, the average
// and the median, and which gifts they cover. All of them or none: a period with fewer than five
// donors has none, however many gifts there were, because one person can give five times (INV-75).
import { roundDiv } from '../num/rounding.ts';
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import { mayBeFewGivers, mayCountPeople } from './small-group.ts';

/** The stored figures of a period, as money_person_cycles holds them. */
export type GiftFiguresInput = {
  scope: string;
  giftDonorCount: number | null;
  giftCount: number | null;
  giftCents: number | null;
  giftMedianCents: number | null;
  giftThrough: string | null;
  itemisationThresholdCents: number | null;
  /** The period's total of the same gifts and its day, which stand beside these figures. */
  individualItemisedCents: number | null;
  through: string | null;
  cycle: number;
  electionsInCycle: number | null;
};

export type GiftFigures = {
  donorCount: number;
  giftCount: number;
  averageCents: number;
  medianCents: number;
  through: string;
  /** The amount above which the law asks for a donor's name; null when not known. */
  thresholdCents: number | null;
};

/** The reporting period a day lies in, counted from year 0: a calendar quarter, for a state half a year. */
function reportingPeriod(day: string, scope: string): number {
  const months = scope === 'federal' ? 3 : 6;
  const month = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  return Math.floor(month / months);
}

/**
 * True when the last gift lies in another reporting period than the end of the period's total, in
 * either direction, and what is between the two may be a few people's (INV-75).
 */
function partsFewGivers(i: GiftFiguresInput, giftCents: number, giftThrough: string): boolean {
  if (i.individualItemisedCents === null || i.through === null) {
    return false;
  }
  const cents = Math.abs(i.individualItemisedCents - giftCents);
  return (
    reportingPeriod(giftThrough, i.scope) !== reportingPeriod(i.through, i.scope) &&
    cents > 0 &&
    mayBeFewGivers({ ...i, cents })
  );
}

/**
 * The period's figures, or null: with fewer than five donors, with any stored figure missing, or
 * where they would part a few people's gifts from the period's total.
 */
export function giftFigures(i: GiftFiguresInput): GiftFigures | null {
  const { giftDonorCount, giftCount, giftCents, giftMedianCents, giftThrough } = i;
  if (
    giftDonorCount === null ||
    giftCount === null ||
    giftCents === null ||
    giftMedianCents === null ||
    giftThrough === null ||
    !mayCountPeople(giftDonorCount) ||
    // Every donor gave at least once: anything else is not a set of figures of the same gifts.
    giftCount < giftDonorCount ||
    giftCents < 0 ||
    partsFewGivers(i, giftCents, giftThrough)
  ) {
    return null;
  }
  return {
    donorCount: giftDonorCount,
    giftCount,
    averageCents: roundDiv(giftCents, giftCount),
    medianCents: giftMedianCents,
    through: giftThrough,
    thresholdCents: i.itemisationThresholdCents,
  };
}

/** Which gifts an average or a median covers, from the amount above which the law asks for a name. */
export function giftsCoveredLine(thresholdCents: number | null): RenderedLine {
  if (thresholdCents === null) {
    return line('money.gifts_covered_itemised', {});
  }
  return thresholdCents === 0
    ? line('money.gifts_covered_all', {})
    : line('money.gifts_covered_over', { thresholdCents });
}

/** The three lines of the figures: about how many donors, the average and median, the gifts covered. */
export function giftLines(g: GiftFigures): {
  donors: RenderedLine;
  average: RenderedLine;
  covered: RenderedLine;
} {
  return {
    donors: line('money.gifts_donors', {
      donorCount: g.donorCount,
      giftCount: g.giftCount,
      through: g.through,
    }),
    average: line('money.gifts_average', {
      averageCents: g.averageCents,
      medianCents: g.medianCents,
    }),
    covered: giftsCoveredLine(g.thresholdCents),
  };
}
