import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import type { HeadlineModel } from './headline-parts.ts';

// CARD-set-location: the prompt for a viewer with no districts. It has no data, no figure and no
// source: it asks for a location and says what happens to the address.

/** The model of the prompt. */
export function buildSetLocationModel(t: TFunction): HeadlineModel {
  return {
    kicker: { issueId: null, label: t('cards:kicker.yourDistricts') },
    top: { kind: 'statement', text: t('cards:location.statement'), steps: 'headline' },
    middle: {
      kind: 'location',
      paragraph: t('cards:location.paragraph'),
      youLabel: t('cards:location.you'),
    },
    bottom: { kind: 'none' },
  };
}

/** The alt text as sentences. The prompt takes no data, and nothing in it is counted or dated. */
export function altTextSentences(_data: null, t: TFunction, _ctx: CardContext): string[] {
  return [t('cards:alt.setLocation')];
}

/** The alt text of the prompt. */
export function altText(data: null, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
