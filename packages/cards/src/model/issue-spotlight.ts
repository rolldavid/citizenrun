import { isIssueId } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import type { IssueSpotlightData } from './card-data.ts';
import { countText } from './figures.ts';
import { carouselScopeLine } from './header.ts';
import { scopeAltSentence } from './headline-parts.ts';
import type { HeadlineModel } from './headline-parts.ts';
import { camelKey } from './keys.ts';

// CARD-issue-spotlight: the title page of a carousel of offices that decide one issue. The pages
// after it are run-against canvases.

/** The issue's short name, as the kicker shows it. */
function issueName(issueId: string, t: TFunction): string {
  return t(`common:issueShort.${camelKey(issueId)}`);
}

/**
 * The model of the title page: the count of offices as its figure, the issue's sentence under it,
 * the issue's tile, and the pager. Null for an issue this build does not know, which has no
 * sentence and no tile.
 */
export function buildSpotlightTitleModel(
  data: IssueSpotlightData,
  t: TFunction,
  ctx: CardContext,
): HeadlineModel | null {
  const { issueId, scope, offices } = data;
  if (!isIssueId(issueId)) {
    return null;
  }
  const key = camelKey(issueId);
  return {
    kicker: { issueId, label: issueName(issueId, t) },
    top: {
      kind: 'titlePage',
      number: countText(offices.length, ctx),
      sentence:
        scope === 'districts' ? t(`cards:spotlightNear.${key}`) : t(`cards:spotlight.${key}`),
    },
    middle: { kind: 'bigIcon', iconIssueId: issueId, fill: 'issue' },
    bottom: { kind: 'pager', note: carouselScopeLine(scope, t), pages: offices.length + 1 },
  };
}

/** The alt text of the title page as sentences: the count and the issue, then where the offices are. Nothing for an issue this build does not know. */
export function altTextSentences(
  data: IssueSpotlightData,
  t: TFunction,
  _ctx: CardContext,
): string[] {
  if (!isIssueId(data.issueId)) {
    return [];
  }
  return [
    t('cards:alt.spotlight', { count: data.offices.length, issue: issueName(data.issueId, t) }),
    scopeAltSentence(data.scope, t),
  ];
}

/** The alt text of the title page: its sentences, one space apart. */
export function altText(data: IssueSpotlightData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
