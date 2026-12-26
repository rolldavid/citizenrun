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

/**
 * The days of the longest reporting period: a quarter for a federal campaign, half a year for a
 * state's. The last gift of a report lies up to that long before the report's last day, so only a
 * longer gap says that the gifts were read from an older file than the total.
 */
const PERIOD_DAYS = { federal: 92, state: 184 } as const;
const DAY_MS = 86_400_000;

/**
 * True when the gifts were read from an older file than the period's total of them, and what lies
 * between the two may be a few people's (INV-75).
 */
function partsFewGivers(i: GiftFiguresInput, giftCents: number, giftThrough: string): boolean {
  if (i.individualItemisedCents === null || i.through === null) {
    return false;
  }
  const gapDays = (Date.parse(i.through) - Date.parse(giftThrough)) / DAY_MS;
  const cents = Math.abs(i.individualItemisedCents - giftCents);
  return (
    gapDays > (i.scope === 'federal' ? PERIOD_DAYS.federal : PERIOD_DAYS.state) &&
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
