import {
  assertNever,
  filingStanding,
  formatDate,
  formatLocalTime,
  isAbout,
} from '@citizenrun/shared';
import type { FilingTrack, LocalDeadline, TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import { checkedDate } from '../text/source-line.ts';
import type { DeadlineData } from './card-data.ts';
import { moneyText } from './figures.ts';
import { factCountText } from './office-facts.ts';
import { officeTitleText, placeAltText, placeText } from './office-text.ts';
import { publisherSourceLine } from './poster-parts.ts';
import type { FactModel, SourceLines } from './region-models.ts';

// CARD-deadline: a countdown to a filing deadline. The one canvas that prints its source, its
// confidence and the caution line, so a screenshot carries them.

/** The model of the Deadline canvas. */
export type DeadlineModel = {
  kickerLabel: string;
  days: number;
  /** The word in the ring on the last day, in place of a count of none; null while days are counted. */
  today: string | null;
  /** Filing is known to be open: the days are days to file, and the last seven stand on the flag. */
  open: boolean;
  caption: string;
  closes: string;
  office: string;
  place: string;
  facts: [FactModel, FactModel];
  sources: SourceLines;
};

/**
 * The deadline and the days to it, and whether filing is known to be open; null when there is no
 * deadline, when it has passed and before filing opens. A cached election can cross its closing hour
 * before the next refresh.
 */
function countOf(
  data: DeadlineData,
  ctx: CardContext,
): { deadline: LocalDeadline; days: number; open: boolean } | null {
  const { filingDeadline: deadline, filingOpens, filingStatus } = data.election;
  if (deadline === null) {
    return null;
  }
  const standing = filingStanding(
    {
      status: filingStatus,
      opensOn: filingOpens,
      closesOn: deadline.date,
      closesTime: deadline.time,
      zone: deadline.timezone,
    },
    ctx.now,
  );
  switch (standing.state) {
    case 'open':
      return { deadline, days: standing.daysLeft, open: true };
    case 'closes':
      return { deadline, days: standing.closesInDays, open: false };
    case 'opens':
    case 'closed':
    case 'unknown':
    case 'none':
      return null;
    default:
      return assertNever(standing);
  }
}

/** The headline track: the first whose closing date is the election's filing deadline. */
function headlineTrack(data: DeadlineData, deadline: LocalDeadline): FilingTrack | null {
  return data.election.tracks.find((track) => track.closesOn === deadline.date) ?? null;
}

/** The fee to file: the headline track's, else the office's. */
function feeOf(data: DeadlineData, track: FilingTrack | null): number | null {
  return track?.feeCents ?? data.office.filingFeeCents;
}

/** The closing line, with a closing time only where one is sourced; never converted to another zone. */
function closesText(
  deadline: LocalDeadline,
  lastDay: boolean,
  t: TFunction,
  ctx: CardContext,
): string {
  const date = formatDate(deadline.date, ctx.locale, 'weekdayShort');
  if (lastDay && deadline.time === null) {
    return t('cards:deadline.closesOnNoHour', { date });
  }
  return deadline.time === null
    ? t('cards:deadline.closesOn', { date })
    : t('cards:deadline.closesOnAt', {
        date,
        time: formatLocalTime(deadline.time, deadline.timezone, t),
      });
}

function signaturesFact(track: FilingTrack | null, t: TFunction, ctx: CardContext): FactModel {
  const label = t('cards:fact.signatures');
  const signatures = track?.signatures ?? null;
  if (track === null || signatures === null) {
    return { kind: 'phrase', phrase: t('common:notKnownYet'), label, dateLine: null };
  }
  return {
    kind: 'figure',
    value: factCountText(signatures, t, ctx),
    aboutWord: isAbout(signatures, track.fieldMeta.signatures ?? null, null)
      ? t('common:about')
      : null,
    label,
    flag: false,
    dateLine: null,
  };
}

function feeFact(fee: number | null, t: TFunction, ctx: CardContext): FactModel {
  const label = t('cards:fact.filingFee');
  if (fee === null) {
    return { kind: 'phrase', phrase: t('common:notKnownYet'), label, dateLine: null };
  }
  return {
    kind: 'figure',
    value: moneyText(fee, ctx),
    aboutWord: null,
    label,
    flag: false,
    dateLine: null,
  };
}

/** Line 1 by the track's confidence, with its publisher, or "State law" when it has no link. */
function confidenceLine(track: FilingTrack, t: TFunction, ctx: CardContext): string | null {
  const date = checkedDate(track.checkedAt, ctx);
  const line = (publisher: string): string => {
    switch (track.confidence) {
      case 'high':
        return t('cards:source.deadlineHigh', { publisher, date });
      case 'medium':
        return t('cards:source.deadlineMedium', { publisher, date });
      case 'low':
        return t('cards:source.deadlineLow', { publisher, date });
      default:
        return assertNever(track.confidence);
    }
  };
  // The shorter wording when the full one leaves too little room for the publisher's name.
  const compact = (publisher: string): string => {
    switch (track.confidence) {
      case 'high':
        return t('cards:source.deadlineHighShort', { publisher, date });
      case 'medium':
        return t('cards:source.deadlineMediumShort', { publisher, date });
      case 'low':
        return t('cards:source.deadlineLowShort', { publisher, date });
      default:
        return assertNever(track.confidence);
    }
  };
  if (track.sourceUrl === null && track.basis === 'scraped') {
    // Read from a page whose address is kept back: no law is its source, and no publisher is named.
    return null;
  }
  // The date was computed from statute when there is no link; a link with no publisher names no one.
  return track.sourceUrl === null
    ? line(t('cards:source.law'))
    : publisherSourceLine(track.sourceUrl, line, compact);
}

function sourcesOf(track: FilingTrack | null, t: TFunction, ctx: CardContext): SourceLines {
  const first = track === null ? null : confidenceLine(track, t, ctx);
  const caution = t('common:confirmBeforeFiling');
  return first === null ? [caution] : [first, caution];
}

/**
 * The model of the Deadline canvas; null when the election has no filing deadline, when it has passed
 * and before filing opens, where the item shows the office's Run-against page instead.
 */
export function buildDeadlineModel(
  data: DeadlineData,
  t: TFunction,
  ctx: CardContext,
): DeadlineModel | null {
  const count = countOf(data, ctx);
  if (count === null) {
    return null;
  }
  const { deadline, days, open } = count;
  const { office, election } = data;
  const track = headlineTrack(data, deadline);
  return {
    kickerLabel: kickerLabel(data, t),
    days,
    today: days === 0 ? t('cards:deadline.today') : null,
    open,
    caption: captionOf(days, open, t),
    closes: closesText(deadline, days === 0, t, ctx),
    office: officeTitleText(office, t),
    place: t('cards:deadline.placeElection', {
      place: placeText(office, t),
      date: formatDate(election.electionDate, ctx.locale, 'medium'),
    }),
    facts: [signaturesFact(track, t, ctx), feeFact(feeOf(data, track), t, ctx)],
    sources: sourcesOf(track, t, ctx),
  };
}

/** What the count counts, or on the last day what the day is. */
function captionOf(days: number, open: boolean, t: TFunction): string {
  if (days === 0) return open ? t('cards:deadline.lastDayToFile') : t('cards:deadline.lastDay');
  return open
    ? t('cards:deadline.daysLeft', { count: days })
    : t('cards:deadline.daysToClose', { count: days });
}

function kickerLabel(data: DeadlineData, t: TFunction): string {
  switch (data.trigger) {
    case 'closing':
      return t('cards:kicker.filingDeadline');
    case 'opened':
      return t('cards:kicker.filingOpen');
    default:
      return assertNever(data.trigger);
  }
}

/**
 * The alt text as sentences: the day count with the office and place, the closing date, the
 * signatures, the fee and the caution line; [] when the canvas is not drawn.
 */
export function altTextSentences(data: DeadlineData, t: TFunction, ctx: CardContext): string[] {
  const count = countOf(data, ctx);
  if (count === null) {
    return [];
  }
  const { deadline, days, open } = count;
  const { office } = data;
  const track = headlineTrack(data, deadline);
  const date = formatDate(deadline.date, ctx.locale, 'weekday');
  const signatures = track?.signatures ?? null;
  const fee = feeOf(data, track);
  const named = { office: office.title, place: placeAltText(office, t) };
  const words = { count: days, ...named };
  const lead =
    days === 0
      ? open
        ? t('cards:alt.deadlineCardToday', named)
        : t('cards:alt.deadlineCardClosesToday', named)
      : open
        ? t('cards:alt.deadlineCard', words)
        : t('cards:alt.deadlineCardCloses', words);
  return [
    lead,
    deadline.time === null
      ? days === 0
        ? t('cards:alt.closesOnNoHour', { date })
        : t('cards:alt.closesOn', { date })
      : t('cards:alt.closesOnAt', {
          date,
          time: formatLocalTime(deadline.time, deadline.timezone, t),
        }),
    signatures === null
      ? t('cards:alt.unknown.signatures')
      : t('cards:alt.signatures', { count: signatures }),
    fee === null
      ? t('cards:alt.unknown.fee')
      : fee === 0
        ? t('cards:alt.feeNone')
        : t('cards:alt.fee', { amount: moneyText(fee, ctx) }),
    t('common:confirmBeforeFiling'),
  ];
}

/** The alt text of the canvas: its sentences, one space apart. */
export function altText(data: DeadlineData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
