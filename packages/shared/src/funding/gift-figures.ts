// The gift figures of a campaign's period (D-1117): how many donors and itemised gifts, the average
// and the median, and which gifts they cover. All of them or none: a period with fewer than five
// donors has none, however many gifts there were, because one person can give five times (INV-75).
import { roundDiv } from '../num/rounding.ts';
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import { mayCountPeople, partFewGivers } from './small-group.ts';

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

/** Days between a general election and the last day of the report before it, and of the one after it. */
const ELECTION_REPORT_DAYS = 20;

/** The general election day of an even year: the first Tuesday after the first Monday in November. */
function generalElectionDay(year: number): number {
  const first = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  return 2 + ((8 - first) % 7);
}

/**
 * The reporting period a day lies in, as a text two days share only within one: a calendar quarter,
 * for a state half a year. The fourth quarter of a federal election year has three reports: to the
 * 20th day before the general election, to the 20th day after it, and to the end of the year.
 */
function reportingPeriod(day: string, scope: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7)) - 1;
  if (scope !== 'federal') {
    return `${String(year)}-${String(Math.floor(month / 6))}`;
  }
  const quarter = Math.floor(month / 3);
  if (quarter < 3 || year % 2 !== 0) {
    return `${String(year)}-${String(quarter)}`;
  }
  const election = Date.UTC(year, 10, generalElectionDay(year));
  const days = Math.round((Date.parse(`${day}T00:00:00Z`) - election) / 86_400_000);
  const report =
    days <= -ELECTION_REPORT_DAYS ? 'pre' : days <= ELECTION_REPORT_DAYS ? 'post' : 'end';
  return `${String(year)}-${String(quarter)}-${report}`;
}

/**
 * True when the last gift lies in another reporting period than the end of the period's total, in
 * either direction, and what is between the two may be a few people's (INV-75).
 */
function partsFewGivers(i: GiftFiguresInput, giftCents: number, giftThrough: string): boolean {
  if (i.individualItemisedCents === null || i.through === null) {
    return false;
  }
  return (
    reportingPeriod(giftThrough, i.scope) !== reportingPeriod(i.through, i.scope) &&
    partFewGivers(i, i.individualItemisedCents, giftCents)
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
