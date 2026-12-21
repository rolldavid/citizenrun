import { assertNever } from '@citizenrun/shared';
import type { CarouselScope, TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import type { PaidOfficesData } from './card-data.ts';
import { moneyText } from './figures.ts';
import { carouselScopeLine } from './header.ts';
import { scopeAltSentence } from './headline-parts.ts';
import type { HeadlineModel } from './headline-parts.ts';

// CARD-paid-offices: the title page of a carousel of offices that pay a yearly amount or more. The
// pages after it are run-against canvases.

/** The issue whose icon, a banknote, stands for pay. The card itself has no issue. */
const PAY_ICON = 'money-in-politics';

/** The sentence under the threshold, by where the offices are. */
function sentenceOf(scope: CarouselScope, t: TFunction): string {
  switch (scope) {
    case 'districts':
      return t('cards:paid.districts');
    case 'state':
      return t('cards:paid.state');
    case 'nation':
      return t('cards:paid.nation');
    default:
      return assertNever(scope);
  }
}

/** The model of the title page: the threshold as its figure, the sentence under it, the banknote, and the pager. */
export function buildPaidTitleModel(
  data: PaidOfficesData,
  t: TFunction,
  ctx: CardContext,
): HeadlineModel {
  const { scope, thresholdCents, offices } = data;
  return {
    kicker: { issueId: null, label: t('cards:kicker.paidOffices') },
    top: {
      kind: 'titlePage',
      number: moneyText(thresholdCents, ctx),
      sentence: sentenceOf(scope, t),
    },
    middle: { kind: 'bigIcon', iconIssueId: PAY_ICON, fill: 'text' },
    bottom: { kind: 'pager', note: carouselScopeLine(scope, t), pages: offices.length + 1 },
  };
}

/** The alt text of the title page as sentences: the threshold, then where the offices are. */
export function altTextSentences(data: PaidOfficesData, t: TFunction, ctx: CardContext): string[] {
  return [
    t('cards:alt.paid', { amount: moneyText(data.thresholdCents, ctx) }),
    scopeAltSentence(data.scope, t),
  ];
}

/** The alt text of the title page: its sentences, one space apart. */
export function altText(data: PaidOfficesData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
