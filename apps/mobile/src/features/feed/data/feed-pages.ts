import type { FeedPage } from '@citizenrun/shared';

import type { FeedInfiniteData } from '@/lib/optimistic-feed';

/** The cache value after a first-page load: one page, no cursor. */
export function firstPageOnly(page: FeedPage): FeedInfiniteData {
  return { pages: [page], pageParams: [undefined] };
}

/** The pages without any item whose key is itemKey; the same object when nothing was removed. */
export function removeFeedItemsByKey(data: FeedInfiniteData, itemKey: string): FeedInfiniteData {
  const pages = data.pages.map((page) => {
    const items = page.items.filter((item) => item.key !== itemKey);
    return items.length === page.items.length ? page : { ...page, items };
  });
  return pages.some((page, index) => page !== data.pages[index]) ? { ...data, pages } : data;
}
