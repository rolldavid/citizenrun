import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { hasOfficeType, illustrationFor } from '../art/illustration.ts';
import type { CardContext } from '../feed.ts';
import { checkedDate } from '../text/source-line.ts';
import type { NationwideStoryData } from './card-data.ts';
import { countText } from './figures.ts';
import { countFact, kindKicker } from './headline-parts.ts';
import type { HeadlineModel } from './headline-parts.ts';
import { camelKey } from './keys.ts';
import type { FactModel, SourceLines } from './region-models.ts';

// CARD-nationwide-story: one office type on the ballot in several states this year. The pages after
// it are run-against canvases, one office per state.

/** The office types of this build that the catalog holds no story sentence for. */
const NO_STORY: ReadonlySet<string> = new Set(['us-president', 'us-vice-president']);

/** True when the catalog holds the story sentence of an office type: one this build knows, but the two with none. */
export function hasStory(officeTypeId: string): boolean {
  return hasOfficeType(officeTypeId) && !NO_STORY.has(officeTypeId);
}

/** The statement, or null for an office type with no sentence: a missing key would print as the key. */
function statementOf(data: NationwideStoryData, t: TFunction, ctx: CardContext): string | null {
  const { officeType, states } = data;
  if (!hasStory(officeType.id)) {
    return null;
  }
  const count = states.length;
  return t(`cards:story.${camelKey(officeType.id)}`, {
    states: t('cards:storyStates', { count, states: countText(count, ctx) }),
  });
}

/** When the newest of the offices' proofs was checked; null when no office has a proof. */
function newestCheck(offices: readonly OfficeSummary[]): string | null {
  let newest: string | null = null;
  for (const office of offices) {
    for (const proof of Object.values(office.fieldMeta)) {
      if (proof === undefined) {
        continue;
      }
      if (newest === null || Date.parse(proof.checkedAt) > Date.parse(newest)) {
        newest = proof.checkedAt;
      }
    }
  }
  return newest;
}

/** The one source line: the day the story's offices were last checked. None when no office has a proof. */
function sourcesOf(data: NationwideStoryData, t: TFunction, ctx: CardContext): SourceLines {
  const checkedAt = newestCheck(data.offices);
  return checkedAt === null ? [] : [t('cards:source.story', { date: checkedDate(checkedAt, ctx) })];
}

/**
 * The model of the story page: the statement over the office type's drawing, then the seats up and
 * beside them the seats with no filer when both are known, and one source line. Null for an office type with
 * no story sentence, which this build does not know or the catalog leaves out.
 */
export function buildStoryModel(
  data: NationwideStoryData,
  t: TFunction,
  ctx: CardContext,
): HeadlineModel | null {
  const statement = statementOf(data, t, ctx);
  if (statement === null) {
    return null;
  }
  const { officeType, offices, seatsUp, unfiledSeats } = data;
  const sources = sourcesOf(data, t, ctx);
  const up = (count: number): FactModel => countFact(count, t('cards:fact.seatsUp'), t, ctx);
  const withoutFacts: HeadlineModel['bottom'] =
    sources.length === 0 ? { kind: 'none' } : { kind: 'sources', sources };
  return {
    kicker: kindKicker(offices[0] ?? null, t('cards:kicker.nationwide')),
    top: { kind: 'statement', text: statement, steps: 'headlineStory' },
    middle: { kind: 'art', illustrationId: illustrationFor(officeType.id) },
    bottom:
      seatsUp === null
        ? withoutFacts
        : {
            kind: 'facts',
            facts:
              unfiledSeats === null
                ? [up(seatsUp)]
                : [up(seatsUp), countFact(unfiledSeats, t('cards:fact.noFiler'), t, ctx)],
            sources,
          },
  };
}

/** The alt text as sentences: the statement, then the states by their codes. Nothing for an office type with no story. */
export function altTextSentences(
  data: NationwideStoryData,
  t: TFunction,
  ctx: CardContext,
): string[] {
  const statement = statementOf(data, t, ctx);
  if (statement === null) {
    return [];
  }
  return [statement, t('cards:alt.storyStates', { list: data.states.join(', ') })];
}

/** The alt text of the story page: its sentences, one space apart. */
export function altText(data: NationwideStoryData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
