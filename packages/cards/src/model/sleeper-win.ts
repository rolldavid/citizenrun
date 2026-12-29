import { assertNever, seatsNotKnown, soleRunOf } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import { officeSourceLines } from '../text/source-line.ts';
import type { SleeperWinData } from './card-data.ts';
import { daysToFileFact } from './office-facts.ts';
import { electionLineText } from './office-text.ts';
import { posterFrame, posterPayFact, publisherSourceLine } from './poster-parts.ts';
import type { PosterModel } from './poster-parts.ts';
import type { SourceLines } from './region-models.ts';
import { deadlineAltSentence, payAltSentence, titleAltSentence } from './run-against.ts';

// CARD-sleeper-win: an office whose last race was uncontested, or one won by a few votes, as a poster.

function uncontestedStatement(data: SleeperWinData, t: TFunction): string {
  const sole = soleRunOf(data.result);
  if (sole === null) {
    return t('cards:results.in');
  }
  return sole === 'nobody_else' ? t('cards:results.uncontested') : t('cards:results.noneListed');
}

/** The statement: nobody else ran, or the margin it was won by. */
function statementOf(data: SleeperWinData, t: TFunction): string {
  const { result } = data;
  switch (data.sleeper) {
    case 'uncontested':
      return uncontestedStatement(data, t);
    case 'close':
      if (result.marginVotes !== null) {
        // With the number of seats not known, nobody is said to have won alone (D-1111).
        return seatsNotKnown(data.office)
          ? t('cards:sleeper.decidedBy', { count: result.marginVotes })
          : t('cards:sleeper.wonBy', { count: result.marginVotes });
      }
      // A close result always has its margin; without one the statement says only what is known.
      return soleRunOf(result) !== null ? uncontestedStatement(data, t) : t('cards:results.in');
    default:
      return assertNever(data.sleeper);
  }
}

/** The second sentence: only what the result row says, with the year of the election. */
function secondOf(data: SleeperWinData, t: TFunction): string {
  const year = data.result.electionDate.slice(0, 4);
  switch (data.sleeper) {
    case 'uncontested':
      if (soleRunOf(data.result) !== 'nobody_else') {
        return t('cards:sleeper.secondNoneListed', { year });
      }
      return seatsNotKnown(data.office)
        ? t('cards:sleeper.secondUncontestedRace', { year })
        : t('cards:sleeper.secondUncontested', { year });
    case 'close':
      return t('cards:sleeper.secondClose', { year });
    default:
      return assertNever(data.sleeper);
  }
}

/** Line 1 names the last election's source; line 2 is the pay line when there is one, else the filing line. */
function sourcesOf(data: SleeperWinData, t: TFunction, ctx: CardContext): SourceLines {
  const { office, result } = data;
  const year = result.electionDate.slice(0, 4);
  const first =
    publisherSourceLine(result.sourceUrl, (publisher) =>
      t('cards:source.lastElection', { publisher, year }),
    ) ?? t('cards:source.lastElectionBare', { year });
  const lines = officeSourceLines(office, t, ctx);
  const second =
    lines.find((entry) => entry.field === 'pay') ?? lines.find((entry) => entry.field === 'filing');
  return second === undefined ? [first] : [first, second.line];
}

/** The model of the poster. Pure: the day count comes from `ctx.now`. */
export function buildSleeperModel(
  data: SleeperWinData,
  t: TFunction,
  ctx: CardContext,
): PosterModel {
  const { office } = data;
  return {
    ...posterFrame(office, t),
    statement: statementOf(data, t),
    second: secondOf(data, t),
    placeLine: electionLineText(office, t, ctx),
    facts: [posterPayFact(office, t, ctx), daysToFileFact(office, t, ctx)],
    sources: sourcesOf(data, t, ctx),
  };
}

/** The alt text as sentences: the title, the statement, the second sentence, the pay and the deadline. */
export function altTextSentences(data: SleeperWinData, t: TFunction, ctx: CardContext): string[] {
  return [
    titleAltSentence(data.office, t),
    statementOf(data, t),
    secondOf(data, t),
    payAltSentence(data.office, t, ctx),
    deadlineAltSentence(data.office, t, ctx),
  ];
}

/** The alt text of the poster: its sentences, one space apart. */
export function altText(data: SleeperWinData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
