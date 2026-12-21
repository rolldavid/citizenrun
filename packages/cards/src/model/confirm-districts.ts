import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import type { HeadlineModel } from './headline-parts.ts';

// CARD-confirm-districts (PC7A-27): the prompt for a viewer whose district lines were redrawn. The
// same canvas as the location prompt, with its own words.

/** The model of the prompt. */
export function buildConfirmDistrictsModel(t: TFunction): HeadlineModel {
  return {
    kicker: { issueId: null, label: t('cards:kicker.yourDistricts') },
    top: { kind: 'statement', text: t('cards:confirm.statement'), steps: 'headline' },
    middle: {
      kind: 'location',
      paragraph: t('cards:confirm.paragraph'),
      youLabel: t('cards:location.you'),
    },
    bottom: { kind: 'none' },
  };
}

/** The alt text as sentences. The prompt takes no data, and nothing in it is counted or dated. */
export function altTextSentences(_data: null, t: TFunction, _ctx: CardContext): string[] {
  return [t('cards:alt.confirmDistricts')];
}

/** The alt text of the prompt. */
export function altText(data: null, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
