import {
  FEED_CONSTANTS,
  assertNever,
  formatDate,
  formatLocalTime,
  payMinimum,
  payMinimumSentence,
  seatsNotKnown,
  sentOrNull,
  openSeatCertainty,
  soleRunOf,
} from '@citizenrun/shared';
import { winLineText } from '@citizenrun/shared/win-path';
import type {
  OfficeSummary,
  OpenSeatCertainty,
  PersonSummary,
  ResultView,
  TFunction,
} from '@citizenrun/shared';
import { illustrationFor } from '../art/illustration.ts';
import { CANVAS } from '../canvas.ts';
import type { CardContext, FeedCanvasOptions } from '../feed.ts';
import { measureText } from '../layout-text.ts';
import { officeSourceLines } from '../text/source-line.ts';
import { electoralVotesIn, moneyText, payUpTo } from './figures.ts';
import { filingCount, isFarDeadline, officeFigures, officePay } from './office-facts.ts';
import {
  electionLineText,
  featuredTermIsOver,
  holderLine,
  holderModel,
  kickerModel,
  officeTitleText,
  placeAltText,
  placeText,
} from './office-text.ts';
import type { BigNumberModel, FactModel, OfficeTopModel, SourceLines } from './region-models.ts';

// CARD-run-against (D-277, D-535): the model of the canvas for an office someone could run for, and
// its alt text as whole sentences.

/** What the canvas is built from. */
export type RunAgainstData = {
  office: OfficeSummary;
  /** The holder shown, or null. */
  featuredPerson: PersonSummary | null;
  /** The office's newest stage result; null where no feed item exists. */
  lastResult: ResultView | null;
};

export type RunAgainstModel = {
  top: OfficeTopModel;
  big: BigNumberModel;
  facts: [FactModel, FactModel];
  sources: SourceLines;
  /**
   * The win line (L-win-path; D-943, D-948), in whole clauses that fit the measure on one line;
   * null, or left out, when the office has none.
   */
  winLine?: string | null;
};

/** The face and size of the win line: the source lines'. */
export const WIN_LINE_STYLE = { face: 'regular', size: CANVAS.type.small } as const;

/** The clauses a line wider than the measure leaves out, in order: whole, from the end. */
const LEFT_OUT_FROM_END = ['ballot', 'record', 'money', 'votes', 'turnout'] as const;

/**
 * The win line of an office as a canvas draws it: the clauses the API sends, worded by L-win-path,
 * on one line. A line wider than the measure leaves out whole clauses from the end, so no figure
 * is cut; a clause the API sends null is never drawn, and one clause too wide to stand alone
 * leaves the canvas without a line. `sourced` is true where the text states a figure of a campaign's
 * money or of a record.
 */
function winLineOf(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): { text: string; sourced: boolean } | null {
  // An ended office invites nobody to run (D-1111).
  if (sentOrNull(office.endedOn) !== null) {
    return null;
  }
  const fits = (text: string): boolean => measureText(text, WIN_LINE_STYLE) <= CANVAS.measure;
  let line = office.winLine;
  let text = winLineText(line, office.seats, t, ctx.locale);
  for (const clause of LEFT_OUT_FROM_END) {
    if (text === null || fits(text)) {
      break;
    }
    if (line[clause] === null) {
      continue;
    }
    const shorter = { ...line, [clause]: null };
    const said = winLineText(shorter, office.seats, t, ctx.locale);
    if (said === null) {
      break;
    }
    line = shorter;
    text = said;
  }
  return text !== null && fits(text)
    ? { text, sourced: line.money !== null || line.record !== null }
    : null;
}

/** Whether an office's canvas may draw a figure of money or of a record, which can be held (INV-82). */
export function drawsMoneyOrRecord(office: OfficeSummary, t: TFunction, ctx: CardContext): boolean {
  return winLineOf(office, t, ctx)?.sourced === true;
}

/** The most source lines a canvas has room for. */
const SOURCE_LINES_MAX = 2;

/** The status of an office card, in the order the first that applies wins; null for none. */
type Status =
  | { kind: 'openSeat'; certainty: OpenSeatCertainty }
  | { kind: 'uncontested'; year: string }
  /** `oneSeat` false: the number of seats is not known, so the race was decided, not won (D-1111). */
  | { kind: 'wonBy'; count: number; oneSeat: boolean };

/**
 * The card's status: an open seat; else the last race was uncontested; else it was won by a
 * margin under the sleeper ratio of the votes cast. A margin with no total of votes is no status.
 */
function statusOf(data: RunAgainstData): Status | null {
  // An invitation to run, whichever it is: none for an office whose government ended (D-1111).
  if (sentOrNull(data.office.endedOn) !== null) {
    return null;
  }
  if (data.office.openSeat !== null) {
    return { kind: 'openSeat', certainty: openSeatCertainty(data.office.openSeat) };
  }
  const result = data.lastResult;
  if (result === null) {
    return null;
  }
  // Where votes went to names not listed, nothing true is short enough for the sticker.
  const sole = soleRunOf(result);
  if (sole === 'none_listed') {
    return null;
  }
  if (sole === 'nobody_else') {
    return { kind: 'uncontested', year: result.electionDate.slice(0, 4) };
  }
  const { marginVotes, totalVotes } = result;
  if (
    marginVotes !== null &&
    totalVotes !== null &&
    totalVotes > 0 &&
    marginVotes / totalVotes < FEED_CONSTANTS.sources.sleeperMarginRatio
  ) {
    return { kind: 'wonBy', count: marginVotes, oneSeat: !seatsNotKnown(data.office) };
  }
  return null;
}

/** The status as the sticker says it, in sentence case. */
function stickerText(status: Status, t: TFunction): string {
  switch (status.kind) {
    case 'openSeat':
      return status.certainty === 'likely'
        ? t('cards:sticker.likelyOpenSeat')
        : t('cards:sticker.openSeat');
    case 'uncontested':
      return t('cards:sticker.uncontested', { year: status.year });
    case 'wonBy':
      return status.oneSeat
        ? t('cards:sticker.wonBy', { count: status.count })
        : t('cards:sticker.decidedBy', { count: status.count });
    default:
      return assertNever(status);
  }
}

/** The status as a sentence of the alt text; null for an open seat, which the holder sentence says. */
function statusSentence(status: Status, t: TFunction): string | null {
  switch (status.kind) {
    case 'openSeat':
      return null;
    case 'uncontested':
      return t('cards:alt.uncontested', { year: status.year });
    case 'wonBy':
      return status.oneSeat
        ? t('cards:alt.wonBy', { count: status.count })
        : t('cards:alt.decidedBy', { count: status.count });
    default:
      return assertNever(status);
  }
}

/**
 * The source lines a canvas draws: pay or the law that sets its least, then filing, then votes only
 * when one of the first two is missing.
 */
function canvasSourceLines(office: OfficeSummary, t: TFunction, ctx: CardContext): SourceLines {
  // The canvas of an office whose government ended draws none of the three figures (D-1111).
  if (sentOrNull(office.endedOn) !== null) {
    return [];
  }
  const lines = officeSourceLines(office, t, ctx);
  const lineOf = (field: 'pay' | 'payLaw' | 'filing' | 'votes'): string[] =>
    lines.filter((entry) => entry.field === field).map((entry) => entry.line);
  return [...lineOf('pay'), ...lineOf('payLaw'), ...lineOf('filing'), ...lineOf('votes')].slice(
    0,
    SOURCE_LINES_MAX,
  );
}

/** The model of the canvas. Pure: the day count comes from `ctx.now`, the photo from `options`. */
export function buildRunAgainstModel(
  data: RunAgainstData,
  t: TFunction,
  ctx: CardContext,
  options: FeedCanvasOptions,
): RunAgainstModel {
  const { office, featuredPerson } = data;
  const { big, facts } = officeFigures(office, t, ctx);
  const status = statusOf(data);
  return {
    top: {
      kicker: kickerModel(office, t),
      title: officeTitleText(office, t),
      place: placeText(office, t),
      electionLine: electionLineText(office, t, ctx),
      holder: holderModel(data, t, ctx),
      // Whether the sticker is drawn is the canvas's to decide; the model holds the text it may draw.
      sticker: options.stickerAllowed && status !== null ? stickerText(status, t) : null,
      // No photo of a person whose term ended: the canvas does not name them (D-1111).
      photoHref:
        featuredPerson === null || sentOrNull(office.featuredHolderTermEndedOn) !== null
          ? null
          : options.photoHrefFor(featuredPerson),
      illustrationId: illustrationFor(office.officeTypeId),
    },
    big,
    facts,
    sources: canvasSourceLines(office, t, ctx),
    winLine: winLineOf(office, t, ctx)?.text ?? null,
  };
}

/** Sentence 1: the office and its place, as written. Every office card's alt text opens with it. */
export function titleAltSentence(office: OfficeSummary, t: TFunction): string {
  return t('cards:alt.title', {
    office: office.title,
    place: placeAltText(office, t),
  });
}

/** Sentence 1 of this card's data. */
function titleSentence(data: RunAgainstData, t: TFunction): string {
  return titleAltSentence(data.office, t);
}

/** The open seat and why it is one: known to be vacant, or left by its holder. */
function openSeatSentence(reason: NonNullable<OfficeSummary['openSeat']>, t: TFunction): string {
  const why = openSeatWhy(reason, t);
  return openSeatCertainty(reason) === 'likely'
    ? t('cards:alt.likelyOpenSeat', { why })
    : t('cards:alt.openSeat', { why });
}

function openSeatWhy(reason: NonNullable<OfficeSummary['openSeat']>, t: TFunction): string {
  switch (reason) {
    case 'vacant':
      return t('cards:alt.openSeatVacant');
    case 'term_limited':
      return t('cards:alt.openSeatTermLimited');
    case 'not_running':
      return t('cards:alt.openSeatNotRunning');
    default:
      return assertNever(reason);
  }
}

/**
 * Sentence 2: the open seat or the holder, with the name as written; null when there is neither.
 * It names the holder's party exactly where the canvas's holder line does.
 */
export function holderSentence(
  data: RunAgainstData,
  t: TFunction,
  ctx: Pick<CardContext, 'now'>,
): string | null {
  const { office, featuredPerson } = data;
  if (office.openSeat !== null) {
    return openSeatSentence(office.openSeat, t);
  }
  if (featuredPerson === null) {
    return null;
  }
  const { name } = featuredPerson;
  if (sentOrNull(office.featuredHolderTermEndedOn) !== null) {
    return t('cards:alt.holderTermEnded', { name });
  }
  const party = holderLine(data, t, ctx)?.party ?? null;
  const over = featuredTermIsOver(office, ctx);
  if (office.featuredHolderSince === null) {
    if (over) {
      return party === null
        ? t('cards:alt.holderLastKnown', { name })
        : t('cards:alt.holderPartyLastKnown', { name, party });
    }
    return party === null
      ? t('cards:alt.holder', { name })
      : t('cards:alt.holderParty', { name, party });
  }
  const year = office.featuredHolderSince.slice(0, 4);
  if (over) {
    return party === null
      ? t('cards:alt.holderTook', { name, year })
      : t('cards:alt.holderPartyTook', { name, party, year });
  }
  return party === null
    ? t('cards:alt.holderSince', { name, year })
    : t('cards:alt.holderPartySince', { name, party, year });
}

/** The pay sentence: the amount per its period, unpaid, or not known yet. */
export function payAltSentence(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const pay = officePay(office);
  if (pay === null) {
    return t('cards:alt.unknown.pay');
  }
  const amount = moneyText(pay.cents, ctx);
  switch (pay.period) {
    case 'year':
      return pay.about ? t('cards:alt.pay_about', { amount }) : t('cards:alt.pay', { amount });
    case 'month':
      return pay.about
        ? t('cards:alt.payMonth_about', { amount })
        : t('cards:alt.payMonth', { amount });
    case 'meeting':
      return pay.about
        ? t('cards:alt.payMeeting_about', { amount })
        : t('cards:alt.payMeeting', { amount });
    case 'day':
      return pay.about
        ? t('cards:alt.payDay_about', { amount })
        : t('cards:alt.payDay', { amount });
    case 'none':
      return t('cards:alt.payNone');
    default:
      return assertNever(pay.period);
  }
}

/**
 * The pay sentence of this canvas: a pay known only as its maximum is said "up to" (D-317), and one
 * known only as its minimum "by law at least" (D-1111).
 */
function payOrMaximumSentence(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const max = payUpTo(office, officePay(office));
  if (max === null) {
    const min = payMinimum(office);
    return min === null ? payAltSentence(office, t, ctx) : payMinimumSentence(min, t, ctx.locale);
  }
  const amount = moneyText(max.cents, ctx);
  switch (max.period) {
    case 'year':
      return t('cards:deal.payUpToYear', { amount });
    case 'month':
      return t('cards:deal.payUpToMonth', { amount });
    case 'meeting':
      return t('cards:deal.payUpToMeeting', { amount });
    case 'day':
      return t('cards:deal.payUpToDay', { amount });
    default:
      return assertNever(max.period);
  }
}

/** The votes sentence: the electoral votes where the canvas draws them, else the votes to win. */
function votesSentence(office: OfficeSummary, t: TFunction): string {
  // With no pay and no maximum to draw, the votes are the canvas's big number.
  const pay = officePay(office);
  const slot = pay === null && payUpTo(office, pay) === null ? 'big' : 'fact';
  const electoral = electoralVotesIn(slot, office, t);
  if (electoral !== null) {
    return t('cards:deal.electoralVotes', { count: electoral });
  }
  if (office.votesToWin === null) {
    return t('cards:alt.unknown.votes');
  }
  return office.votesEstimated === true
    ? t('cards:alt.votes_about', { count: office.votesToWin })
    : t('cards:alt.votes', { count: office.votesToWin });
}

/**
 * The deadline sentence says what the canvas shows: a day count, never without its date; for a
 * deadline too far off for the canvas to count, or filing not known to be open, its date alone; and
 * before filing opens both of its days.
 */
export function deadlineAltSentence(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const filing = filingCount(office, ctx);
  switch (filing.kind) {
    case 'countable':
      if (isFarDeadline(filing.days)) {
        return t('cards:alt.closesOn', { date: formatDate(filing.date, ctx.locale, 'weekday') });
      }
      if (filing.days === 0) {
        return filing.time === null
          ? t('cards:alt.deadlineToday')
          : t('cards:alt.deadlineTodayAt', { time: formatLocalTime(filing.time, filing.zone, t) });
      }
      return t('cards:alt.deadlineOn', {
        count: filing.days,
        date: formatDate(filing.date, ctx.locale, 'weekday'),
      });
    case 'opens':
      return t('cards:alt.opensAndCloses', {
        opens: formatDate(filing.opensOn, ctx.locale, 'weekday'),
        closes: formatDate(filing.date, ctx.locale, 'weekday'),
      });
    case 'closes':
      return t('cards:alt.closesOn', { date: formatDate(filing.date, ctx.locale, 'weekday') });
    case 'closed':
      return t('cards:alt.deadlineClosed');
    case 'noElection':
      return t('cards:alt.noElection');
    case 'retired':
      return t('cards:alt.retired');
    case 'filledAt':
      return filing.at === 'caucus' ? t('cards:alt.caucus') : t('cards:alt.partyMeeting');
    case 'unknown':
      return t('cards:alt.unknown.deadline');
    default:
      return assertNever(filing);
  }
}

/** The sentence of an office whose government ended: the day, and that nobody can run for it. */
export function endedAltSentence(endedOn: string, t: TFunction, ctx: CardContext): string {
  return t('cards:alt.governmentEnded', { date: formatDate(endedOn, ctx.locale, 'long') });
}

/**
 * The alt text of the canvas as sentences, in order: the title, the holder when there is one, the
 * status when there is one, the pay, the votes to win and the filing deadline. Each is one catalog
 * sentence, and names are as written, never folded. The status is said whether or not the sticker
 * is drawn. An office whose government ended has the title and that alone.
 */
export function altTextSentences(data: RunAgainstData, t: TFunction, ctx: CardContext): string[] {
  const endedOn = sentOrNull(data.office.endedOn);
  if (endedOn !== null) {
    return [titleSentence(data, t), endedAltSentence(endedOn, t, ctx)];
  }
  const holder = holderSentence(data, t, ctx);
  const status = statusOf(data);
  const statusLine = status === null ? null : statusSentence(status, t);
  return [
    titleSentence(data, t),
    ...(holder === null ? [] : [holder]),
    ...(statusLine === null ? [] : [statusLine]),
    payOrMaximumSentence(data.office, t, ctx),
    votesSentence(data.office, t),
    deadlineAltSentence(data.office, t, ctx),
  ];
}

/** The alt text of the canvas: its sentences, one space apart. */
export function altText(data: RunAgainstData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}

// The package's entry exports it under this name, which an app build looks up in this module.
export { altText as runAgainstAltText };
