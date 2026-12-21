import { describe, expect, it } from 'vitest';

import {
  fixtureFeedData,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPost,
  postItem,
  runAgainstItem,
  setLocationItem,
} from '@/lib/optimistic-feed.fixtures';

import { firstPageOnly, removeFeedItemsByKey } from './feed-pages';

const POST = fixtureFeedPost(10);

describe('firstPageOnly', () => {
  it('firstPageOnly has one page and no cursor', () => {
    const page = fixtureFeedPage([setLocationItem(0)], 'next');
    expect(firstPageOnly(page)).toEqual({ pages: [page], pageParams: [undefined] });
    expect(firstPageOnly(page).pages[0]).toBe(page);
  });
});

describe('removeFeedItemsByKey', () => {
  it('removes every item with the key', () => {
    const office = runAgainstItem(1, fixtureFeedOffice(20));
    const first = fixtureFeedPage([postItem(0, POST), office], 'one');
    const second = fixtureFeedPage([setLocationItem(2), postItem(3, POST)], 'two');
    const third = fixtureFeedPage([setLocationItem(4)]);
    const data = fixtureFeedData([first, second, third]);

    const removed = removeFeedItemsByKey(data, `post:${POST.id}`);

    expect(removed.pages.map((page) => page.items.map((item) => item.key))).toEqual([
      [office.key],
      ['prompt:set_location'],
      ['prompt:set_location'],
    ]);
    expect(removed.pages[0]?.items[0]).toBe(office);
    expect(removed.pages[2]).toBe(third);
    expect(removed.pageParams).toBe(data.pageParams);
    expect(removed.pages[0]?.nextCursor).toBe('one');
  });

  it('returns the same object when nothing is removed', () => {
    const data = fixtureFeedData([fixtureFeedPage([postItem(0, POST)])]);
    expect(removeFeedItemsByKey(data, 'post:00000000-0000-4000-8000-000000000999')).toBe(data);
  });
});
