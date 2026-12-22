import { formatDate } from '@citizenrun/shared';
import type { CandidacyView, OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '../art/office-art.tsx';
import type { CardContext } from '../feed.ts';
import type {
  DeadlineData,
  IssueSpotlightData,
  NationwideStoryData,
  PaidOfficesData,
  ResultsData,
  SleeperWinData,
} from './card-data.ts';
import { buildDeadlineModel } from './deadline.ts';
import type { HeadlineModel } from './headline-parts.ts';
import {
  buildSpotlightTitleModel,
  altTextSentences as spotlightAltSentences,
} from './issue-spotlight.ts';
import { buildStoryModel } from './nationwide-story.ts';
import { leadIssueId, officeTitleText } from './office-text.ts';
import { buildPaidTitleModel, altTextSentences as paidAltSentences } from './paid-offices.ts';
import { buildResultsModel } from './results.ts';
import { buildSleeperModel } from './sleeper-win.ts';
import type { ThumbModel } from './thumbnail.ts';

// CARD-thumbnail: the builders of the kinds other than the office's, reached through
// `@citizenrun/cards/server` (D-1052); the root entry also hands the app `buildStatementThumb`, whose
// filing thumbnail Explore's grid draws, and every card builder these call is in the root entry
// already. Each takes its words and its drawing from its card's own builder, and no thumbnail shows
// a day count without its date. The office kind's builder is in thumbnail.ts.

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
