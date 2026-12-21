import { FeedPageSchema } from '@citizenrun/shared';
import type { FeedItem, FeedPage, FeedReasonView, TFunction } from '@citizenrun/shared';
import type { Page } from '@playwright/test';

import { apiHeaders } from './api.ts';
import { t } from './catalog.ts';

export async function nextFeedPage(
  page: Page,
  match: { cursor: boolean; refresh?: boolean },
): Promise<FeedPage> {
  const response = await page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === '/v1/feed' &&
      r.request().method() === 'GET' &&
      r.ok() &&
      url.searchParams.has('cursor') === match.cursor &&
      url.searchParams.has('refresh') === (match.refresh ?? false)
    );
  });
  return FeedPageSchema.parse(await response.json());
}
function label({ labelKey, params }: FeedReasonView, t: TFunction): string {
  const { name, office, place, state, issue } = params;
  switch (labelKey) {
    case 'feed:why.explore':
    case 'feed:why.suggestions':
    case 'feed:why.setLocation':
      return t(labelKey);
    case 'feed:why.followUser':
    case 'feed:why.followPerson':
      if (name) return t(labelKey, { name });
      break;
    case 'feed:why.followOffice':
    case 'feed:why.deadline':
      if (office) return t(labelKey, { office });
      break;
    case 'feed:why.district':
      if (place) return t(labelKey, { place });
      break;
    case 'feed:why.state':
      if (state) return t(labelKey, { state });
      break;
    case 'feed:why.issue':
      if (issue) return t(labelKey, { issue });
      break;
  }
  return t('feed:why.popular');
}
export function reasonSentence(reason: FeedReasonView): string {
  return label(reason, t as unknown as TFunction);
}
export async function readFeed(page: Page, params: Record<string, string>): Promise<FeedPage> {
  const result = await page.request.get('/v1/feed', { headers: await apiHeaders(page), params });
  return FeedPageSchema.parse(await result.json());
}
export async function findInSnapshot(
  page: Page,
  first: FeedPage,
  matches: (item: FeedItem) => boolean,
  maxPages: number,
): Promise<FeedItem | null> {
  let current = first;
  for (let count = 0; count < maxPages; count += 1) {
    const found = current.items.find(matches);
    if (found) return found;
    if (!current.nextCursor || count + 1 >= maxPages) break;
    current = await readFeed(page, { cursor: current.nextCursor });
    if (current.snapshotId !== first.snapshotId) throw new Error('Unexpected feed snapshot change');
  }
  return null;
}
