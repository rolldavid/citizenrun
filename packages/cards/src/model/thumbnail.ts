import { assertNever, formatDate } from '@citizenrun/shared';
import type { CandidacyView, OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '../art/office-art.tsx';
import { CANVAS } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { clipText, measureText } from '../layout-text.ts';
import type { TextStyle } from '../layout-text.ts';
import type {
  DeadlineData,
  IssueSpotlightData,
  NationwideStoryData,
  PaidOfficesData,
  ResultsData,
  SleeperWinData,
} from './card-data.ts';
import { buildDeadlineModel } from './deadline.ts';
import { compactCountText, compactMoneyText, countText, moneyText } from './figures.ts';
import type { HeadlineModel } from './headline-parts.ts';
import {
  buildSpotlightTitleModel,
  altTextSentences as spotlightAltSentences,
} from './issue-spotlight.ts';
import { buildStoryModel } from './nationwide-story.ts';
import { filingCount, officePay } from './office-facts.ts';
import type { FilingCount, OfficePay } from './office-facts.ts';
import { leadIssueId, officeTitleText, placeText } from './office-text.ts';
import { buildPaidTitleModel, altTextSentences as paidAltSentences } from './paid-offices.ts';
import type { BigNumberModel } from './region-models.ts';
import { buildResultsModel } from './results.ts';
import type { RunAgainstData } from './run-against.ts';
import { buildSleeperModel } from './sleeper-win.ts';

// CARD-thumbnail: the models of the grid thumbnails, one kind per template of a card. Each takes
// its words and its drawing from its card's own builder. The office thumbnail makes the same choice
// of figure and takes the same estimate word as the office's card, under a caption short enough for
// a cell, and no thumbnail shows a day count without its date.

/** CARD-thumbnail: one member per kind of thumbnail. */
export type ThumbModel =
  | {
      kind: 'office';
      /** The lead issue, whose tile the thumbnail carries; null for none. */
      issueId: string | null;
      /** The office title, or what stands for a title the face cannot draw. */
      title: string;
      illustrationId: string;
      big: BigNumberModel;
      /** The day count with its date, the date alone, or the place; '' when nothing of the place can be drawn. */
      lastLine: string;
    }
  | {
      kind: 'poster';
      /** The issue of the poster's kicker, whose tile the thumbnail carries; null for none. */
      issueId: string | null;
      statement: string;
      office: string;
      /** Drawn in the district's place when there is no outline. */
      illustrationId: string;
      outline: { svg: string; bbox: [number, number, number, number] } | null;
    }
  | {
      kind: 'deadline';
      days: number;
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

/** The width the figure is fitted to, after its estimate word: the measure. */
export const THUMB_FIGURE_WIDTH = CANVAS.measure;
/** The room inside the last line's pill, at its left and right. */
export const THUMB_LINE_PADDING = 44;
/** The width the last line keeps to: its pill's inner width. */
export const THUMB_LINE_WIDTH = CANVAS.measure - 2 * THUMB_LINE_PADDING;
/** The estimate word before the figure: the size of the thumbnail's other words, the smallest a thumbnail sets. */
export const THUMB_ABOUT_STYLE: TextStyle = { face: 'medium', size: CANVAS.type.thumb.caption };
export const THUMB_CAPTION_STYLE: TextStyle = { face: 'medium', size: CANVAS.type.thumb.caption };
export const THUMB_LINE_STYLE: TextStyle = { face: 'medium', size: CANVAS.type.thumb.line };

/** The units between the estimate word and the figure after it. */
const ABOUT_GAP = 22;
/** The most code points a thumbnail caption may have. */
const CAPTION_BUDGET = 14;
/** From this many days the date prints its year in place of the weekday. */
const YEAR_FROM_DAYS = 330;

/** The width the estimate word takes before the figure, with its gap; 0 without a word. */
export function thumbAboutPrefix(aboutWord: string | null): number {
  return aboutWord === null ? 0 : measureText(aboutWord, THUMB_ABOUT_STYLE) + ABOUT_GAP;
}

/** True when a figure after its estimate word is wider than the measure at the figure's smallest size. */
function overflowsThumb(value: string, aboutWord: string | null): boolean {
  const width = measureText(value, { face: 'bold', size: CANVAS.type.thumb.bigNumber.min });
  return thumbAboutPrefix(aboutWord) + width > THUMB_FIGURE_WIDTH;
}

/** A figure for the thumbnail: in full, or compact only when it is too wide at the smallest size. */
function figure(
  full: string,
  compact: () => string,
  aboutWord: string | null,
  caption: string,
): BigNumberModel {
  return {
    kind: 'figure',
    value: overflowsThumb(full, aboutWord) ? compact() : full,
    aboutWord,
    caption,
  };
}

/** The caption under pay: its period alone. The hours a week do not fit a cell. */
function payCaption(period: OfficePay['period'], t: TFunction): string {
  switch (period) {
    case 'year':
      return t('cards:thumb.captionYear');
    case 'month':
      return t('cards:thumb.captionMonth');
    case 'meeting':
      return t('cards:thumb.captionMeeting');
    case 'none':
      return t('cards:thumb.captionUnpaid');
    default:
      return assertNever(period);
  }
}

/**
 * The one figure of a thumbnail: the first of pay, votes to win and days to file that is known,
 * or the unknown phrase for pay when none is.
 */
function bigOf(
  data: RunAgainstData,
  filing: FilingCount,
  t: TFunction,
  ctx: CardContext,
): BigNumberModel {
  const { office } = data;
  const pay = officePay(office);
  if (pay !== null) {
    const { cents } = pay;
    return figure(
      moneyText(cents, ctx),
      () => compactMoneyText(cents, t, ctx),
      pay.about ? t('common:about') : null,
      payCaption(pay.period, t),
    );
  }
  const votes = office.votesToWin;
  if (votes !== null) {
    return figure(
      countText(votes, ctx),
      () => compactCountText(votes, t, ctx),
      office.votesEstimated === true ? t('common:about') : null,
      t('cards:thumb.captionVotes'),
    );
  }
  if (filing.kind === 'countable') {
    const { days } = filing;
    return figure(
      countText(days, ctx),
      () => compactCountText(days, t, ctx),
      null,
      t('cards:thumb.captionDays', { count: days }),
    );
  }
  return {
    kind: 'unknown',
    phrase: t('common:notKnownYet'),
    caption: t('cards:run.captionPayOnly'),
  };
}

/**
 * The last line: the day count with its date, or the date alone when both do not fit; with no
 * deadline to count to, the place, cut to the line's width.
 */
function lastLineOf(
  data: RunAgainstData,
  filing: FilingCount,
  t: TFunction,
  ctx: CardContext,
): string {
  if (filing.kind !== 'countable') {
    return clipText(placeText(data.office, t), THUMB_LINE_STYLE, THUMB_LINE_WIDTH);
  }
  const date = formatDate(
    filing.date,
    ctx.locale,
    filing.days >= YEAR_FROM_DAYS ? 'medium' : 'weekdayShort',
  );
  const line = t('cards:thumb.daysDate', { count: filing.days, date });
  return measureText(line, THUMB_LINE_STYLE) > THUMB_LINE_WIDTH ? date : line;
}

/** The office thumbnail of one office. Pure: reads no clock; the date comes from ctx.now. */
export function buildOfficeThumb(
  data: RunAgainstData,
  t: TFunction,
  ctx: CardContext,
): OfficeThumbModel {
  const { office } = data;
  const filing = filingCount(office, ctx);
  return {
    kind: 'office',
    issueId: leadIssueId(office),
    title: officeTitleText(office, t),
    illustrationId: illustrationFor(office.officeTypeId),
    big: bigOf(data, filing, t, ctx),
    lastLine: lastLineOf(data, filing, t, ctx),
  };
}

/** The poster thumbnail of a sleeper win or of a result: the poster's statement over its district and its office. */
export function buildPosterThumb(
  input: { kind: 'sleeper_win'; data: SleeperWinData } | { kind: 'results'; data: ResultsData },
  t: TFunction,
  ctx: CardContext,
): Extract<ThumbModel, { kind: 'poster' }> {
  const poster =
    input.kind === 'sleeper_win'
      ? buildSleeperModel(input.data, t, ctx)
      : buildResultsModel(input.data, t, ctx);
  return {
    kind: 'poster',
    issueId: poster.kicker.issueId,
    statement: poster.statement,
    office: poster.office,
    illustrationId: poster.illustrationId,
    outline: poster.outline,
  };
}

/**
 * The deadline thumbnail: the day count with what it counts, and the date filing closes. Null when
 * the Deadline canvas is not drawn: the election has no filing deadline, or it has passed.
 */
export function buildDeadlineThumb(
  data: DeadlineData,
  t: TFunction,
  ctx: CardContext,
): Extract<ThumbModel, { kind: 'deadline' }> | null {
  const card = buildDeadlineModel(data, t, ctx);
  const deadline = data.election.filingDeadline;
  if (card === null || deadline === null) {
    return null;
  }
  return {
    kind: 'deadline',
    days: card.days,
    caption: card.caption,
    closes: t('cards:thumb.closes', {
      date: formatDate(deadline.date, ctx.locale, 'weekdayShort'),
    }),
    office: card.office,
  };
}

/** The tile of a title page: the middle part of its headline model. */
function titleTile(
  model: HeadlineModel | null,
): Extract<HeadlineModel['middle'], { kind: 'bigIcon' }> | null {
  return model !== null && model.middle.kind === 'bigIcon' ? model.middle : null;
}

/**
 * The title-page thumbnail of a carousel: the first sentence of the title page's alt text over the
 * page's own tile. Null where the title page is not drawn: a spotlight on an issue this build does
 * not know.
 */
export function buildTitleThumb(
  input:
    | { kind: 'issue_spotlight'; data: IssueSpotlightData }
    | { kind: 'paid_offices'; data: PaidOfficesData },
  t: TFunction,
  ctx: CardContext,
): Extract<ThumbModel, { kind: 'titlePage' }> | null {
  const tile = titleTile(
    input.kind === 'issue_spotlight'
      ? buildSpotlightTitleModel(input.data, t, ctx)
      : buildPaidTitleModel(input.data, t, ctx),
  );
  const [sentence] =
    input.kind === 'issue_spotlight'
      ? spotlightAltSentences(input.data, t, ctx)
      : paidAltSentences(input.data, t, ctx);
  if (tile === null || sentence === undefined) {
    return null;
  }
  return { kind: 'titlePage', sentence, iconIssueId: tile.iconIssueId, fill: tile.fill };
}

/** The statement thumbnail of a filing: that someone filed for the office, with the office's lead issue and drawing. */
export function buildStatementThumb(
  data: { office: OfficeSummary; candidacy: CandidacyView },
  t: TFunction,
  _ctx: CardContext,
): Extract<ThumbModel, { kind: 'statement' }> {
  const { office } = data;
  return {
    kind: 'statement',
    issueId: leadIssueId(office),
    statement: t('cards:filing.statement', { office: officeTitleText(office, t) }),
    illustrationId: illustrationFor(office.officeTypeId),
  };
}

/**
 * The statement thumbnail of a nationwide story: the story's statement, the lead issue of its first
 * office and the office type's drawing. Null for an office type with no story.
 */
export function buildStoryThumb(
  data: NationwideStoryData,
  t: TFunction,
  ctx: CardContext,
): Extract<ThumbModel, { kind: 'statement' }> | null {
  const story = buildStoryModel(data, t, ctx);
  if (story === null || story.top.kind !== 'statement' || story.middle.kind !== 'art') {
    return null;
  }
  return {
    kind: 'statement',
    issueId: story.kicker.issueId,
    statement: story.top.text,
    illustrationId: story.middle.illustrationId,
  };
}

/** The length of a string in code points. */
function lengthOf(text: string): number {
  return Array.from(text).length;
}

function bigProblems(big: BigNumberModel): string[] {
  const problems: string[] = [];
  if (big.kind === 'figure') {
    if (overflowsThumb(big.value, big.aboutWord)) {
      problems.push(`big number "${big.value}" does not fit the measure`);
    }
    if (big.aboutWord !== null && lengthOf(big.aboutWord) > CANVAS.budget.aboutWord) {
      problems.push(
        `estimate word "${big.aboutWord}" is over ${String(CANVAS.budget.aboutWord)} characters`,
      );
    }
  } else {
    const smallest = CANVAS.type.heroUnknown.at(-1) ?? CANVAS.type.heroUnknown[0];
    if (measureText(big.phrase, { face: 'medium', size: smallest }) > THUMB_FIGURE_WIDTH) {
      problems.push(`unknown phrase "${big.phrase}" does not fit the measure`);
    }
  }
  if (lengthOf(big.caption) > CAPTION_BUDGET) {
    problems.push(`caption "${big.caption}" is over ${String(CAPTION_BUDGET)} characters`);
  } else if (measureText(big.caption, THUMB_CAPTION_STYLE) > THUMB_FIGURE_WIDTH) {
    problems.push(`caption "${big.caption}" does not fit the measure`);
  }
  return problems;
}

/**
 * One sentence per fit problem of the office thumbnail; [] when every line keeps to its slot. A
 * place is cut to the last line's width when the model is built, so a last line that is still too
 * wide is a day count or a date. A last line that fell back to the date alone is no problem.
 */
export function thumbFitProblems(model: OfficeThumbModel): string[] {
  return [
    ...bigProblems(model.big),
    ...(measureText(model.lastLine, THUMB_LINE_STYLE) > THUMB_LINE_WIDTH
      ? [`thumbnail line "${model.lastLine}" does not fit its pill`]
      : []),
  ];
}
