import {
  assertNever,
  filledAt,
  formatDate,
  formatLocalTime,
  formatNumber,
  isAbout,
  localDateTimeIn,
  officeComesNext,
  officeFilingStanding,
  payMinimum,
  sentOrNull,
} from '@citizenrun/shared';
import type { OfficeSummary, PayMinimum, SummaryVote, TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import { dateLineFits } from '../regions/facts.tsx';
import {
  compactCountText,
  compactMoneyText,
  countText,
  electoralVotesIn,
  electoralVotesWords,
  moneyText,
  overflowsBigSlot,
  payUpTo,
  upToWord,
} from './figures.ts';
import type { BigNumberModel, FactModel } from './region-models.ts';

// The three numbers of an office canvas (CARD-run-against): pay, votes to win and days to file.
// The first that is known takes the big slot and the others that are known are the facts, in that
// order. A number nobody knows has no tile, and nothing says that it is missing (D-1175).

/** A fact figure is compact from this many up; a money fact from this many dollars. */
const FACT_COMPACT_FROM = 10_000;
/** A day count of this many or fewer puts its label on the flag. */
export const FLAG_DAYS = 7;
/** From this many days a date prints its year in place of the weekday. */
export const YEAR_FROM_DAYS = 330;
/** The most days a canvas counts. A deadline further away is its month and its year. */
const COUNTED_DAYS = 365;
const CENTS = 100;

/** What an office pays, per its period; `none` is an unpaid office. */
export type OfficePay = {
  cents: number;
  period: 'year' | 'month' | 'meeting' | 'day' | 'none';
  /** True when the amount takes the estimate word. */
  about: boolean;
};

/**
 * The pay of an office, or null when it is not known. A yearly figure wins over an amount per
 * period, and a daily or per-meeting amount is never made a yearly one.
 */
export function officePay(office: OfficeSummary): OfficePay | null {
  const meta = office.fieldMeta;
  if (office.payKind === 'none') {
    const proof = meta.payAnnualCents ?? meta.payAmountCents ?? null;
    return { cents: 0, period: 'none', about: isAbout(0, proof, null) };
  }
  if (office.payAnnualCents !== null) {
    return {
      cents: office.payAnnualCents,
      period: 'year',
      about: isAbout(office.payAnnualCents, meta.payAnnualCents ?? null, null),
    };
  }
  if (office.payAmountCents !== null && office.payPeriod !== null) {
    return {
      cents: office.payAmountCents,
      period: office.payPeriod,
      about: isAbout(office.payAmountCents, meta.payAmountCents ?? null, null),
    };
  }
  return null;
}

/** The day filing closes, and how many days away it is. */
type ClosingDay = { days: number; date: string; zone: string | null };

/** Where an office's filing stands for a day count. */
export type FilingCount =
  /** Filing is open: the days left to file are counted. */
  | ({ kind: 'countable'; time: string | null } & ClosingDay)
  /** Filing has not opened, and the day it opens is known. */
  | ({ kind: 'opens'; opensOn: string; opensInDays: number } & ClosingDay)
  /** Whether filing is open is not known: the closing day is said, and no day left to file. */
  | ({ kind: 'closes' } & ClosingDay)
  | { kind: 'closed' }
  | { kind: 'noElection' }
  /** No next election is looked for of an office that is no longer listed. */
  | { kind: 'retired' }
  /** A party seat that no one files for. */
  | { kind: 'filledAt'; at: 'caucus' | 'party_meeting' }
  | { kind: 'unknown' };

/**
 * Where filing stands, by the one decision every row and card takes (officeFilingStanding): closed
 * when filing has closed, whatever the date says, since the last day is closed after its closing
 * hour; countable while filing is open; its two days, or its closing day alone, where it is not known
 * to be open; otherwise no longer listed, filled at a caucus or a meeting, no election, or not known.
 */
export function filingCount(office: OfficeSummary, ctx: CardContext): FilingCount {
  if (office.filingStatus === 'closed') {
    return { kind: 'closed' };
  }
  const deadline = office.filingDeadline;
  if (deadline !== null) {
    const standing = officeFilingStanding(office, ctx.now);
    const { date, time, timezone: zone } = deadline;
    const opensOn = sentOrNull(office.filingOpens);
    switch (standing.state) {
      case 'closed':
      case 'unknown':
        return { kind: standing.state };
      case 'open':
        return { kind: 'countable', days: standing.daysLeft, date, time, zone };
      case 'opens':
        return opensOn === null
          ? { kind: 'closes', days: standing.closesInDays, date, zone }
          : {
              kind: 'opens',
              opensOn,
              opensInDays: standing.opensInDays,
              days: standing.closesInDays,
              date,
              zone,
            };
      case 'closes':
        return { kind: 'closes', days: standing.closesInDays, date, zone };
      case 'none':
        break;
      default:
        return assertNever(standing);
    }
  }
  const noElection = office.filingStatus === 'no_election';
  if (noElection && office.retiredAt !== null) {
    return { kind: 'retired' };
  }
  const at = filledAt(office);
  if (at !== null) {
    return { kind: 'filledAt', at };
  }
  return noElection ? { kind: 'noElection' } : { kind: 'unknown' };
}

/**
 * Where the filing for the vote of a picture stands. The picture names what comes next: beside a vote
 * that is held before people can file for a later one, filing has closed.
 */
export function pictureFiling(office: OfficeSummary, ctx: CardContext): FilingCount {
  const comes = officeComesNext(office, ctx.now);
  return comes.next === 'vote' && !comes.isFiled ? { kind: 'closed' } : filingCount(office, ctx);
}

/** The vote a picture names: the next one, or the one that its days to file are for; null for none. */
export function pictureVote(office: OfficeSummary, ctx: CardContext): SummaryVote | null {
  const comes = officeComesNext(office, ctx.now);
  return comes.next === 'nothing' ? null : comes.vote;
}

/** True when a deadline is too far off to count days to: its month and its year are said instead. */
export function isFarDeadline(days: number): boolean {
  return days > COUNTED_DAYS;
}

/** The most days a shared card counts to a deadline; past them it says its date alone. */
const SAID_DAYS = 90;

/** True when a shared card says a deadline by its date and not by a count of days. */
export function saysDate(days: number): boolean {
  return days > SAID_DAYS;
}

/** The first of the lines that fits a fact tile whole; the last, the shortest, when none does. */
function firstThatFits(lines: readonly [string, ...string[]]): string {
  return lines.find(dateLineFits) ?? lines.at(-1) ?? lines[0];
}

/**
 * The closing date under a day count, whole. Where the tile has no room for it the weekday goes
 * first, then "closes"; the year goes last, and only in the year that is running.
 */
function closesLine(filing: ClosingDay, t: TFunction, ctx: CardContext): string {
  const { days, date, zone } = filing;
  const medium = formatDate(date, ctx.locale, 'medium');
  const dated = t('cards:fact.closesYear', { date: medium });
  const today = localDateTimeIn(zone, ctx.now).date;
  const bare =
    date.slice(0, 4) === today.slice(0, 4)
      ? [medium, formatDate(date, ctx.locale, 'short')]
      : [medium];
  return days >= YEAR_FROM_DAYS
    ? firstThatFits([dated, ...bare])
    : firstThatFits([
        t('cards:fact.closes', { date: formatDate(date, ctx.locale, 'weekdayShort') }),
        dated,
        ...bare,
      ]);
}

/**
 * A day as a fact figure: the date with no year in the months ahead, and else the month and the year.
 * The whole date stands under it where the figure leaves some of it out.
 */
function dayFact(
  label: string,
  day: ClosingDay,
  ctx: CardContext,
): Extract<FactModel, { kind: 'figure' }> {
  const near = day.days < YEAR_FROM_DAYS;
  return {
    kind: 'figure',
    value: formatDate(day.date, ctx.locale, near ? 'short' : 'monthYear'),
    aboutWord: null,
    label,
    flag: false,
    dateLine: firstThatFits([
      formatDate(day.date, ctx.locale, 'weekdayMedium'),
      formatDate(day.date, ctx.locale, 'medium'),
    ]),
  };
}

/** A count as a fact figure: compact from 10,000. */
export function factCountText(n: number, t: TFunction, ctx: CardContext): string {
  return compactCountText(n, t, ctx);
}

/** An amount as a fact figure: compact from $10,000. */
export function factMoneyText(cents: number, t: TFunction, ctx: CardContext): string {
  return cents >= FACT_COMPACT_FROM * CENTS
    ? compactMoneyText(cents, t, ctx)
    : moneyText(cents, ctx);
}

/** The hours-a-week part of a pay caption: the hours as written, and whether they are an estimate. */
function hoursOf(
  office: OfficeSummary,
  ctx: CardContext,
): { hours: string; count: number; about: boolean } | null {
  const count = office.hoursPerWeek;
  if (count === null) {
    return null;
  }
  return {
    hours: formatNumber(count, ctx.locale, 1),
    count,
    about: isAbout(count, office.fieldMeta.hoursPerWeek ?? null, null),
  };
}

/** The caption under pay in the big slot: its period, and the hours a week when they are known. */
function payCaption(pay: OfficePay, office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const week = hoursOf(office, ctx);
  switch (pay.period) {
    case 'year':
      if (office.fullTime === true) {
        return t('cards:run.captionYearFullTime');
      }
      if (week === null) {
        return t('cards:run.captionYear');
      }
      return week.about
        ? t('cards:run.captionYearHours_about', { hours: week.hours, count: week.count })
        : t('cards:run.captionYearHours', { hours: week.hours, count: week.count });
    case 'month':
      return t('cards:run.captionMonth');
    case 'meeting':
      if (week === null) {
        return t('cards:run.captionMeeting');
      }
      return week.about
        ? t('cards:run.captionMeetingHours_about', { hours: week.hours, count: week.count })
        : t('cards:run.captionMeetingHours', { hours: week.hours, count: week.count });
    case 'day':
      if (week === null) {
        return t('cards:run.captionDay');
      }
      return week.about
        ? t('cards:run.captionDayHours_about', { hours: week.hours, count: week.count })
        : t('cards:run.captionDayHours', { hours: week.hours, count: week.count });
    case 'none':
      if (week === null) {
        return t('cards:run.captionUnpaid');
      }
      return week.about
        ? t('cards:run.captionUnpaidHours_about', { hours: week.hours, count: week.count })
        : t('cards:run.captionUnpaidHours', { hours: week.hours, count: week.count });
    default:
      return assertNever(pay.period);
  }
}

/** The period of a legal pay minimum, as the line under its fact. */
function payMinimumPeriod(min: PayMinimum, t: TFunction): string {
  switch (min.period) {
    case 'year':
      return t('cards:run.captionYear');
    case 'month':
      return t('cards:run.captionMonth');
    case 'meeting':
      return t('cards:run.captionMeeting');
    case 'day':
      return t('cards:run.captionDay');
    default:
      return assertNever(min.period);
  }
}

/**
 * The least the law allows, as the first fact, where the pay is not known: under a label that says
 * so, and whole, since a rounded amount could claim more (D-1111). Null where no law is on file.
 */
function payLeastFact(min: PayMinimum | null, t: TFunction, ctx: CardContext): FactModel | null {
  return min === null
    ? null
    : {
        kind: 'figure',
        value: moneyText(min.cents, ctx),
        aboutWord: null,
        label: t('cards:fact.payLeast'),
        flag: false,
        dateLine: payMinimumPeriod(min, t),
      };
}

/** A figure for the big slot: in full, or compact only when it is too wide at the smallest size. */
function bigFigure(
  full: string,
  compact: () => string,
  aboutWord: string | null,
  caption: string,
): BigNumberModel {
  return {
    kind: 'figure',
    value: overflowsBigSlot(full, aboutWord) ? compact() : full,
    aboutWord,
    caption,
  };
}

function aboutWordWhen(about: boolean, t: TFunction): string | null {
  return about ? t('common:about') : null;
}

/**
 * Votes to win as a fact, or null where they are not known. An office won by electoral votes states
 * them in their place.
 */
function votesFact(office: OfficeSummary, t: TFunction, ctx: CardContext): FactModel | null {
  const electoral = electoralVotesIn('fact', office, t);
  if (electoral !== null) {
    return {
      kind: 'figure',
      value: countText(electoral, ctx),
      aboutWord: null,
      label: electoralVotesWords(t),
      flag: false,
      dateLine: null,
    };
  }
  if (office.votesToWin === null) {
    return null;
  }
  return {
    kind: 'figure',
    value: factCountText(office.votesToWin, t, ctx),
    aboutWord: aboutWordWhen(office.votesEstimated === true, t),
    label: t('cards:fact.votesToWin'),
    flag: false,
    dateLine: null,
  };
}

/**
 * Days to file as a fact: the count with its closing date, on the flag at seven days or fewer; past
 * a year, the month and the year filing closes with the whole date under them, and no count. Before
 * filing opens, the day it opens over the closing date; where it is not known to be open, the closing
 * day alone. Else "closed" or the unknown phrase, of the next election or of the days; that the
 * office is no longer listed, or where a party seat is filled. A day count is exact, so it never takes
 * the estimate word, and it never appears without its date.
 */
export function daysToFileFact(office: OfficeSummary, t: TFunction, ctx: CardContext): FactModel {
  const filing = pictureFiling(office, ctx);
  switch (filing.kind) {
    case 'countable':
      if (isFarDeadline(filing.days)) {
        return dayFact(t('cards:fact.filingCloses'), filing, ctx);
      }
      // The last day is named, never counted, over its closing hour.
      if (filing.days === 0) {
        return {
          ...dayFact(t('cards:fact.closesToday'), filing, ctx),
          flag: true,
          dateLine:
            filing.time === null
              ? t('cards:fact.hourNotKnown')
              : formatLocalTime(filing.time, filing.zone, t),
        };
      }
      return {
        kind: 'figure',
        value: countText(filing.days, ctx),
        aboutWord: null,
        label: t('cards:fact.daysToFile', { count: filing.days }),
        flag: filing.days <= FLAG_DAYS,
        dateLine: closesLine(filing, t, ctx),
      };
    case 'opens':
      return {
        ...dayFact(
          t('cards:fact.filingOpens'),
          { days: filing.opensInDays, date: filing.opensOn, zone: filing.zone },
          ctx,
        ),
        dateLine: closesLine(filing, t, ctx),
      };
    case 'closes':
      return dayFact(t('cards:fact.filingCloses'), filing, ctx);
    case 'closed':
      return {
        kind: 'phrase',
        phrase: t('cards:fact.filingClosed'),
        label: t('cards:fact.filing'),
        dateLine: null,
      };
    case 'noElection':
      return {
        kind: 'phrase',
        phrase: t('common:notKnownYet'),
        label: t('cards:fact.nextElection'),
        dateLine: null,
      };
    case 'retired':
      return {
        kind: 'phrase',
        phrase: t('cards:fact.retired'),
        label: t('cards:fact.office'),
        dateLine: null,
      };
    case 'filledAt':
      return {
        kind: 'phrase',
        phrase: filing.at === 'caucus' ? t('cards:fact.caucus') : t('cards:fact.partyMeeting'),
        label: t('cards:fact.filledAt'),
        dateLine: null,
      };
    case 'unknown':
      return {
        kind: 'phrase',
        phrase: t('common:notKnownYet'),
        label: t('cards:fact.daysToFile', { count: 0 }),
        dateLine: null,
      };
    default:
      return assertNever(filing);
  }
}

/** The same, or null where neither the days nor the next election are known. */
function knownDaysFact(office: OfficeSummary, t: TFunction, ctx: CardContext): FactModel | null {
  const { kind } = pictureFiling(office, ctx);
  return kind === 'noElection' || kind === 'unknown' ? null : daysToFileFact(office, t, ctx);
}

/** What stands under the top zone: the figure tile, and the facts under it, none to two. */
export type OfficeFigures = {
  big: BigNumberModel | null;
  facts: readonly FactModel[];
  /** Whether the day of the next election stands in the big slot: nothing of the three is known. */
  electionLeads: boolean;
};

function known(...facts: (FactModel | null)[]): readonly FactModel[] {
  return facts.filter((fact): fact is FactModel => fact !== null);
}

/** The figure tile and the facts of an office whose government ended. */
function endedFigures(t: TFunction): OfficeFigures {
  return {
    big: { kind: 'unknown', phrase: t('cards:ended.phrase'), caption: t('cards:ended.caption') },
    facts: [
      {
        kind: 'phrase',
        phrase: t('cards:fact.filingClosed'),
        label: t('cards:fact.filing'),
        dateLine: null,
      },
      {
        kind: 'phrase',
        phrase: t('cards:fact.noneSet'),
        label: t('cards:fact.nextElection'),
        dateLine: null,
      },
    ],
    electionLeads: false,
  };
}

/** The day of the next election in the big slot; null for an office with none on file. */
function electionFigure(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): BigNumberModel | null {
  const vote = pictureVote(office, ctx);
  return vote === null
    ? null
    : {
        kind: 'unknown',
        phrase: formatDate(vote.election.electionDate, ctx.locale, 'medium'),
        caption: t('cards:fact.nextElection'),
      };
}

/**
 * The big number and the facts of an office, each of them known. When pay is not known the next known
 * number takes the big slot, and the least the law allows is the first fact. With none of the three
 * known the day of the next election leads, and with no election either there is no figure tile. The
 * office of a government that ended pays nothing, wins no votes and closes on no day, so it has none
 * of the three (D-1111).
 */
export function officeFigures(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): OfficeFigures {
  if (sentOrNull(office.endedOn) !== null) {
    return endedFigures(t);
  }
  const pay = officePay(office);
  const votes = votesFact(office, t, ctx);
  const days = knownDaysFact(office, t, ctx);
  if (pay !== null) {
    const { cents } = pay;
    return {
      big: bigFigure(
        moneyText(cents, ctx),
        () => compactMoneyText(cents, t, ctx),
        aboutWordWhen(pay.about, t),
        payCaption(pay, office, t, ctx),
      ),
      facts: known(votes, days),
      electionLeads: false,
    };
  }
  // A pay known only as its maximum stands in the pay's place after "up to" (D-317).
  const max = payUpTo(office, pay);
  if (max !== null) {
    return {
      big: bigFigure(
        moneyText(max.cents, ctx),
        () => compactMoneyText(max.cents, t, ctx),
        upToWord(t),
        payCaption({ ...max, about: false }, office, t, ctx),
      ),
      facts: known(votes, days),
      electionLeads: false,
    };
  }
  // The least the law allows never takes the slot of a number that is known (D-1111).
  const min = payMinimum(office);
  const least = payLeastFact(min, t, ctx);
  const electoral = electoralVotesIn('big', office, t);
  if (electoral !== null) {
    return {
      big: bigFigure(
        countText(electoral, ctx),
        () => compactCountText(electoral, t, ctx),
        null,
        electoralVotesWords(t),
      ),
      facts: known(least, days),
      electionLeads: false,
    };
  }
  const votesToWin = office.votesToWin;
  if (votesToWin !== null) {
    return {
      big: bigFigure(
        countText(votesToWin, ctx),
        () => compactCountText(votesToWin, t, ctx),
        aboutWordWhen(office.votesEstimated === true, t),
        t('cards:run.captionVotes'),
      ),
      facts: known(least, days),
      electionLeads: false,
    };
  }
  const filing = pictureFiling(office, ctx);
  // A deadline too far off to count, or today, is no number to lead with: it keeps its own tile.
  if (filing.kind === 'countable' && filing.days > 0 && !isFarDeadline(filing.days)) {
    return {
      big: bigFigure(
        countText(filing.days, ctx),
        () => compactCountText(filing.days, t, ctx),
        null,
        t('cards:run.captionDays', {
          count: filing.days,
          date: formatDate(filing.date, ctx.locale, 'weekdayShort'),
        }),
      ),
      facts: known(least),
      electionLeads: false,
    };
  }
  const election = electionFigure(office, t, ctx);
  return { big: election, facts: known(least, days), electionLeads: election !== null };
}
