import {
  assertNever,
  daysUntil,
  formatDate,
  OFFICE_FAMILY_TINT,
  OFFICE_ILLUSTRATION_FAMILY,
  openSeatCertainty,
} from '@citizenrun/shared';
import type { LevelId, OfficeSort, OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '../art/illustration.ts';
import type { LocatedPlace } from '../art/locate-place.ts';
import { CANVAS } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { fitNumber, measureText } from '../layout-text.ts';
import type { TextStyle } from '../layout-text.ts';
import { compactCountText, compactMoneyText, countText, moneyText, upToWord } from './figures.ts';
import {
  filingCount,
  FLAG_DAYS,
  isFarDeadline,
  officePay,
  YEAR_FROM_DAYS,
} from './office-facts.ts';
import type { OfficePay } from './office-facts.ts';
import { officePlace } from './office-place.ts';
import { leadIssueId, levelLabel, officeTitleText, placeText } from './office-text.ts';
import { hourlyCents, orderValueOf } from './order-value.ts';
import type { OrderValue } from './order-value.ts';
import type { RunAgainstData } from './run-against.ts';

// CARD-thumbnail: the models of the grid thumbnails, one kind per template of a card. This file
// builds the office's: a picture, the filing date, the title, the level with the place, and the one
// strongest figure known, or the value of the order the grid is in. What is not known is left off, and
// said only where the grid is ordered by it. The candidate's builder is in
// thumbnail-candidate.ts, and the builders of the kinds only the server draws are in
// thumbnail-kinds.ts (D-1052).

/** The tints an office's picture may stand on: decoration, and never the coral that says Run (D-909). */
export type ThumbTint = (typeof OFFICE_FAMILY_TINT)[keyof typeof OFFICE_FAMILY_TINT];

/** The one figure at the foot of an office's tile, with the words before and after it. */
export type ThumbFigure = {
  /** The estimate word, or the name of a score; null for an exact figure. */
  before: string | null;
  value: string;
  /** What the figure counts; null where the value says it. */
  after: string | null;
};

/** CARD-thumbnail: one member per kind of thumbnail. */
export type ThumbModel =
  | {
      kind: 'office';
      /** The lead issue, whose tile stands on the picture; null for none. */
      issueId: string | null;
      picture:
        | { kind: 'drawing'; illustrationId: string }
        | { kind: 'place'; place: LocatedPlace; illustrationId: string };
      tint: ThumbTint;
      /**
       * When filing closes, or in a list of the votes to come the day of the vote; null when filing has
       * closed or no date is known. `soon`: filing closes in seven days or fewer.
       */
      date: { text: string; soon: boolean } | null;
      /** The office title, or what stands for a title the face cannot draw. */
      title: string;
      level: LevelId;
      /** The place, or the level's name when nothing of the place can be drawn. */
      place: string;
      /** Why the seat is known to be open; null where it is not known to be. */
      open: string | null;
      /** The value the grid is ordered by, else the strongest known figure; null when none is known. */
      figure: ThumbFigure | null;
      /** Said in the figure's place where the grid is ordered by a value this office has none of. */
      missing: string | null;
    }
  | {
      kind: 'candidate';
      /** The person's photo; null stands their initials in its place. */
      photoHref: string | null;
      initials: string;
      /** Where the candidacy stands: "Filed"; null for a status that is no filing. */
      tag: string | null;
      name: string;
      /** The office and its place. */
      line: string;
      /** What the tile is of: "Candidate". */
      word: string;
    }
  | {
      kind: 'poster';
      /** The issue of the poster's kicker, whose tile the thumbnail carries; null for none. */
      issueId: string | null;
      statement: string;
      office: string;
      illustrationId: string;
      /** Where the office is in its state; null where its drawing is the picture. */
      place: LocatedPlace | null;
    }
  | {
      kind: 'deadline';
      days: number;
      /** The word in place of the count on the last day; null while days are counted. */
      today: string | null;
      /** What the count counts: "days left to file". */
      caption: string;
      /** The closing date, which the count never goes without. */
      closes: string;
      office: string;
    }
  | {
      kind: 'titlePage';
      /** The first sentence of the title page's alt text. */
      sentence: string;
      iconIssueId: string;
      /** `issue`: the issue's own tile. `text`: the card has no issue, so the tile takes the brand. */
      fill: 'issue' | 'text';
    }
  | {
      kind: 'statement';
      /** The lead issue, whose tile the thumbnail carries; null for none. */
      issueId: string | null;
      statement: string;
      illustrationId: string;
    };

/** The office member of CARD-thumbnail. */
export type OfficeThumbModel = Extract<ThumbModel, { kind: 'office' }>;

const TYPE = CANVAS.type.gridTile;

/** The left and right edge of a tile's words, and the width between them. */
export const TILE_MARGIN = 65;
export const TILE_MEASURE = CANVAS.width - 2 * TILE_MARGIN;
/** The words beside the figure, the place and the date: the smallest a thumbnail sets. */
export const TILE_WORDS: TextStyle = { face: 'medium', size: TYPE.words };
/** The room between the figure and a word beside it. */
export const FIGURE_GAP = 22;
/** The widest a date may run in its pill: what the issue's tile leaves it. */
export const DATE_WIDTH = 742;
/** The widest the words of an open seat may run in their pill, which has the picture's width. */
export const OPEN_WIDTH = 894;

/** The width the words beside a figure take, with their gaps. */
export function figureWordsWidth(figure: ThumbFigure): number {
  return [figure.before, figure.after]
    .filter((word): word is string => word !== null)
    .reduce((width, word) => width + measureText(word, TILE_WORDS) + FIGURE_GAP, 0);
}

/** True when a figure of `size` is wider with its words than the tile. */
function overflows(figure: ThumbFigure, size: number): boolean {
  const width = measureText(figure.value, { face: 'bold', size });
  return figureWordsWidth(figure) + width > TILE_MEASURE;
}

/**
 * The size a figure is set at: the largest at which it stands on one line with its words. Between
 * the longest words, "about" and "per day served", it may go down to the size of the words.
 */
export function figureSize(figure: ThumbFigure): number {
  const { min, max } = TYPE.figure;
  return fitNumber(figure.value, TILE_MEASURE - figureWordsWidth(figure), {
    min: overflows(figure, min) ? TYPE.words : min,
    max,
  });
}

/** A figure in full, or compact only when it is too wide at the smallest size. */
function figureOf(
  words: Pick<ThumbFigure, 'before' | 'after'>,
  full: string,
  compact: () => string,
): ThumbFigure {
  const whole = { ...words, value: full };
  return overflows(whole, TYPE.figure.min) ? { ...words, value: compact() } : whole;
}

/** What a paid amount is paid for: its period alone. */
function payWord(period: Exclude<OfficePay['period'], 'none'>, t: TFunction): string {
  switch (period) {
    case 'year':
      return t('cards:thumb.captionYear');
    case 'month':
      return t('cards:thumb.captionMonth');
    case 'meeting':
      return t('cards:thumb.captionMeeting');
    case 'day':
      return t('cards:thumb.captionDay');
    default:
      return assertNever(period);
  }
}

/** The strongest known figure: what the office pays, else the votes it takes to win; null for neither. */
function strongestFigure(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): ThumbFigure | null {
  const pay = officePay(office);
  if (pay !== null) {
    const { cents, period } = pay;
    if (period === 'none') {
      return { before: null, value: t('cards:thumb.unpaid'), after: null };
    }
    return figureOf(
      { before: pay.about ? t('common:about') : null, after: payWord(period, t) },
      moneyText(cents, ctx),
      () => compactMoneyText(cents, t, ctx),
    );
  }
  const votes = office.votesToWin;
  if (votes === null) {
    return null;
  }
  return figureOf(
    {
      before: office.votesEstimated === true ? t('common:about') : null,
      after: t('cards:thumb.captionVotes'),
    },
    countText(votes, ctx),
    () => compactCountText(votes, t, ctx),
  );
}

type Foot = Pick<OfficeThumbModel, 'figure' | 'missing'>;

/** A score of an order, out of 100 and named: a bare number would say nothing. */
function scoreFoot(value: Extract<OrderValue, { kind: 'score' }>, t: TFunction): Foot {
  const { of, score } = value;
  if (score === null) return { figure: null, missing: t('cards:thumb.scoreUnknown') };
  const before =
    of === 'overall'
      ? t('cards:thumb.overall')
      : of === 'impact'
        ? t('cards:thumb.impact')
        : t('cards:thumb.ease');
  return {
    figure: { before, value: String(score), after: t('cards:thumb.captionScore') },
    missing: null,
  };
}

/** The pay of an order, for the period the order is by. */
function payFoot(
  value: Extract<OrderValue, { kind: 'pay' }>,
  t: TFunction,
  ctx: CardContext,
): Foot {
  const { per, cents, bound } = value;
  if (cents === null) {
    const missing =
      per === 'year'
        ? t('cards:thumb.payUnknown')
        : per === 'term'
          ? t('cards:thumb.termPayUnknown')
          : t('cards:thumb.hourlyPayUnknown');
    return { figure: null, missing };
  }
  if (cents === 0) {
    return { figure: { before: null, value: t('cards:thumb.unpaid'), after: null }, missing: null };
  }
  const shown = per === 'hour' ? hourlyCents(cents) : cents;
  const after =
    per === 'year'
      ? t('cards:thumb.captionYear')
      : per === 'term'
        ? t('cards:thumb.captionTerm')
        : t('cards:thumb.captionHour');
  const before = bound === null ? null : bound === 'about' ? t('common:about') : upToWord(t);
  return {
    figure: figureOf({ before, after }, moneyText(shown, ctx), () =>
      compactMoneyText(shown, t, ctx),
    ),
    missing: null,
  };
}

/** The foot of the tile: the value the grid is ordered by, else the strongest figure known. */
function footOf(office: OfficeSummary, sort: OfficeSort, t: TFunction, ctx: CardContext): Foot {
  const value = orderValueOf(office, sort);
  if (value === null) return { figure: strongestFigure(office, t, ctx), missing: null };
  return value.kind === 'score' ? scoreFoot(value, t) : payFoot(value, t, ctx);
}

/**
 * The value an office is ordered by, as its tile words it, for a row and for a tile's name; null
 * where orderValueOf gives none.
 */
export function orderValueText(
  office: OfficeSummary,
  sort: OfficeSort,
  t: TFunction,
  ctx: CardContext,
): string | null {
  if (orderValueOf(office, sort) === null) return null;
  const { figure, missing } = footOf(office, sort, t, ctx);
  if (figure === null) return missing;
  const { before, value, after } = figure;
  return [before, value, after].filter((part) => part !== null).join(' ');
}

/** Why the seat is open, in the words of the picture's pill; null where it is not known to be. */
export function openSeatText(office: OfficeSummary, t: TFunction): string | null {
  const { openSeat } = office;
  if (openSeat === null) return null;
  const why = openSeatWhy(openSeat, t);
  return openSeatCertainty(openSeat) === 'likely'
    ? t('cards:thumb.likelyOpen', { why })
    : t('cards:thumb.open', { why });
}

function openSeatWhy(openSeat: NonNullable<OfficeSummary['openSeat']>, t: TFunction): string {
  switch (openSeat) {
    case 'vacant':
      return t('cards:thumb.openVacant');
    case 'term_limited':
      return t('cards:thumb.openTermLimited');
    case 'not_running':
      return t('cards:thumb.openNotRunning');
    default:
      return assertNever(openSeat);
  }
}

/** A day in the width of the pill: past a year its month and its year, near it no year at all. */
function pillDay(day: string, days: number, ctx: CardContext): string {
  if (isFarDeadline(days)) return formatDate(day, ctx.locale, 'monthYear');
  return formatDate(day, ctx.locale, days >= YEAR_FROM_DAYS ? 'medium' : 'short');
}

/**
 * When filing closes, as the pill says it: the day count with its date; past a year, the month and
 * the year with no count. A count never goes without its date, and a date is never cut: where both
 * do not fit, the date stands alone. Before filing opens the pill says the day it opens, and where it
 * is not known to be open the closing day alone, each with its word.
 */
function dateOf(office: OfficeSummary, t: TFunction, ctx: CardContext): OfficeThumbModel['date'] {
  const filing = filingCount(office, ctx);
  if (filing.kind === 'opens') {
    const date = pillDay(filing.opensOn, filing.opensInDays, ctx);
    return { text: t('cards:thumb.opens', { date }), soon: false };
  }
  if (filing.kind === 'closes') {
    const date = pillDay(filing.date, filing.days, ctx);
    return { text: t('cards:thumb.closes', { date }), soon: false };
  }
  if (filing.kind !== 'countable') {
    return null;
  }
  const { days } = filing;
  const date = pillDay(filing.date, days, ctx);
  if (isFarDeadline(days)) {
    return { text: date, soon: false };
  }
  // The last day is said, and as "today" only where its closing hour is known.
  if (days === 0) {
    return {
      text:
        filing.time === null ? t('cards:thumb.closes', { date }) : t('cards:thumb.today', { date }),
      soon: true,
    };
  }
  const whole = t('cards:thumb.daysDate', { count: days, date });
  return {
    text: measureText(whole, TILE_WORDS) > DATE_WIDTH ? date : whole,
    soon: days <= FLAG_DAYS,
  };
}

type NextVote = NonNullable<OfficeSummary['nextVote']>;

/** The words of a vote with its day. `short` keeps what the reader must not miss, in fewer words. */
function voteWords(vote: NextVote, date: string, t: TFunction, short: boolean): string {
  if (vote.expected) {
    return short
      ? t('cards:thumb.votesExpectedShort', { date })
      : t('cards:thumb.votesExpected', { date });
  }
  switch (vote.kind) {
    case 'primary':
      return t('cards:thumb.votesPrimary', { date });
    case 'primary_runoff':
      return short
        ? t('cards:thumb.votesRunoff', { date })
        : t('cards:thumb.votesPrimaryRunoff', { date });
    case 'general_runoff':
      return t('cards:thumb.votesRunoff', { date });
    case 'general':
    case 'special':
    case 'retention':
      // A vote on keeping a holder is never a next vote.
      return t('cards:thumb.votes', { date });
    default:
      return assertNever(vote.kind);
  }
}

/** The day of a vote, with its year where it is most of a year away. */
function voteDay(vote: NextVote, ctx: CardContext): string {
  // The threshold is months away, so the zone of the office does not matter to it.
  const daysOff = daysUntil(vote.electionDate, null, ctx.now);
  return formatDate(vote.electionDate, ctx.locale, daysOff >= YEAR_FROM_DAYS ? 'medium' : 'short');
}

/**
 * The day of the office's next vote, with the kind of vote where it is a primary or a runoff; said as
 * expected where the day is worked out. Null where none is known.
 */
export function nextVoteText(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const vote = office.nextVote;
  return vote === null ? null : voteWords(vote, voteDay(vote, ctx), t, false);
}

/**
 * The pill of a list that is of the votes to come: the vote's day in place of the filing day. The
 * first that fits of the whole words, the short ones, and the short ones with the month and the year.
 */
function voteDateOf(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): OfficeThumbModel['date'] {
  const vote = office.nextVote;
  if (vote === null) {
    return null;
  }
  const day = voteDay(vote, ctx);
  const month = voteWords(vote, formatDate(vote.electionDate, ctx.locale, 'monthYear'), t, true);
  const text = [voteWords(vote, day, t, false), voteWords(vote, day, t, true)].find(
    (words) => measureText(words, TILE_WORDS) <= DATE_WIDTH,
  );
  return { text: text ?? month, soon: false };
}

/** The office's own drawing; else its place in its state; else the drawing its type is lent. */
function pictureOf(office: OfficeSummary): OfficeThumbModel['picture'] {
  const place = officePlace(office);
  const illustrationId = illustrationFor(office.officeTypeId);
  return place === null
    ? { kind: 'drawing', illustrationId }
    : { kind: 'place', place, illustrationId };
}

/** The tint of the family an office's drawing belongs to, as C-OfficeTile takes it. */
function tintOf(office: OfficeSummary): ThumbTint {
  const family = OFFICE_ILLUSTRATION_FAMILY[illustrationFor(office.officeTypeId)];
  return family === undefined ? 'tintBlue' : OFFICE_FAMILY_TINT[family];
}

/**
 * The office thumbnail of one office, in a list ordered by `sort`. `date`: which day the pill says, of
 * the filing or of the next vote. Pure: reads no clock; the date comes from ctx.now.
 */
export function buildOfficeThumb(
  data: RunAgainstData,
  t: TFunction,
  ctx: CardContext,
  sort: OfficeSort = 'opportunity',
  date: 'filing' | 'vote' = 'filing',
): OfficeThumbModel {
  const { office } = data;
  const place = placeText(office, t);
  return {
    kind: 'office',
    issueId: leadIssueId(office),
    picture: pictureOf(office),
    tint: tintOf(office),
    date: date === 'vote' ? voteDateOf(office, t, ctx) : dateOf(office, t, ctx),
    title: officeTitleText(office, t),
    level: office.level,
    place: place === '' ? levelLabel(office.level, t) : place,
    open: openSeatText(office, t),
    ...footOf(office, sort, t, ctx),
  };
}

/**
 * One sentence per fit problem of the office thumbnail; [] when every line keeps to its slot. A
 * title or a place that is cut when it is drawn is data, and is no problem here.
 */
export function thumbFitProblems(model: OfficeThumbModel): string[] {
  const { date, figure, missing, open } = model;
  return [
    ...(date !== null && measureText(date.text, TILE_WORDS) > DATE_WIDTH
      ? [`thumbnail date "${date.text}" does not fit its pill`]
      : []),
    ...(figure !== null && overflows(figure, TYPE.words)
      ? [`thumbnail figure "${figure.value}" does not fit with its words`]
      : []),
    ...(missing !== null && measureText(missing, TILE_WORDS) > TILE_MEASURE
      ? [`thumbnail words "${missing}" do not fit the tile`]
      : []),
    ...(open !== null && measureText(open, TILE_WORDS) > OPEN_WIDTH
      ? [`thumbnail words "${open}" do not fit their pill`]
      : []),
  ];
}
