import { assertNever } from '@citizenrun/shared';
import type { CarouselScope, OfficeSummary, TFunction } from '@citizenrun/shared';
import type { PlaceSceneMark } from '../art/place-scene.tsx';
import type { CardContext } from '../feed.ts';
import { factCountText } from './office-facts.ts';
import { leadIssueId } from './office-text.ts';
import type { FactModel, KickerModel, SourceLines } from './region-models.ts';

// CARD-template-headline: the model of the one headline canvas, and what its six cards share.

/** The model of a headline canvas: a kicker, a statement or a title page's figure, one middle part, then facts, a pager, sources or nothing. */
export type HeadlineModel = {
  kicker: KickerModel;
  top:
    | { kind: 'statement'; text: string; steps: 'headline' | 'headlineFiling' | 'headlineStory' }
    | { kind: 'titlePage'; number: string; sentence: string };
  middle:
    | {
        kind: 'bigIcon';
        iconIssueId: string;
        /** `issue`: the issue's own tile. `text`: the card has no issue, so the tile takes the brand. */
        fill: 'issue' | 'text';
      }
    | {
        kind: 'person';
        name: string | null;
        tag: string;
        date: string | null;
        illustrationId: string;
      }
    | { kind: 'art'; illustrationId: string }
    | {
        kind: 'location';
        paragraph: string;
        /** `open`: the viewer's place is not known. `question`: it is, and may be out of date. */
        mark: PlaceSceneMark;
      };
  bottom:
    | { kind: 'pager'; note: string; pages: number }
    | { kind: 'facts'; facts: [FactModel, FactModel] | [FactModel]; sources: SourceLines }
    | { kind: 'sources'; sources: SourceLines }
    | { kind: 'none' };
};

/**
 * The kicker of a card with a kind ("New filing", "Nationwide"): the lead issue's tile of `office`
 * still leads the label, so the color on the canvas is named by its icon. No office, no tile.
 */
export function kindKicker(office: OfficeSummary | null, label: string): KickerModel {
  return { issueId: office === null ? null : leadIssueId(office), label };
}

/** A plain count as a fact: compact from 10,000, exact, with no date line. */
export function countFact(count: number, label: string, t: TFunction, ctx: CardContext): FactModel {
  return {
    kind: 'figure',
    value: factCountText(count, t, ctx),
    aboutWord: null,
    label,
    flag: false,
    dateLine: null,
  };
}

/** Where a carousel's offices are, as a sentence of the alt text. */
export function scopeAltSentence(scope: CarouselScope, t: TFunction): string {
  switch (scope) {
    case 'districts':
      return t('cards:alt.scopeDistricts');
    case 'state':
      return t('cards:alt.scopeState');
    case 'nation':
      return t('cards:alt.scopeNation');
    default:
      return assertNever(scope);
  }
}
