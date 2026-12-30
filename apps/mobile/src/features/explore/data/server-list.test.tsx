import type { ExploreItemPage, Issue, PublicPageData } from '@citizenrun/shared';
import { getListExploreInfiniteQueryKey, getListIssuesQueryKey } from '@citizenrun/shared/api';
import { InfiniteQueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { linksFake } from '@/test/platform/links';

import { keepServerList, SERVER_LIST_FRESH_MS } from './server-list';

const PAGE: ExploreItemPage = {
  items: [{ kind: 'office', office: fixtureOfficeSummary() }],
  nextCursor: 'after-the-first',
};
const ISSUES: Issue[] = [{ id: 'rent-housing', name: 'Housing and rent', icon: 'rent', sort: 1 }];
const DATA: PublicPageData = {
  v: 1,
  route: 'explore',
  params: {},
  mode: 'initial',
  data: PAGE,
  issues: ISSUES,
};
const KEY = getListExploreInfiniteQueryKey({ allIssues: 'true' });

function kept(): unknown {
  return queryClient.get().getQueryData(KEY);
}

beforeEach(() => {
  resetPublicPageDataForTests();
  linksFake.reset();
  queryClient.get().clear();
});

afterEach(() => {
  vi.useRealTimers();
});

/** How often a grid that is opened now asks the server for its list. */
async function askedByAGrid(): Promise<number> {
  const ask = vi.fn(() => Promise.resolve(PAGE));
  const grid = new InfiniteQueryObserver(queryClient.get(), {
    queryKey: KEY,
    queryFn: ask,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: () => undefined,
  });
  grid.subscribe(() => undefined)();
  await Promise.resolve();
  return ask.mock.calls.length;
}

describe('keepServerList', () => {
  it('the grid asks for nothing while the list is new, and as ever after that', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    linksFake.scriptPublicPageData(DATA);
    keepServerList();
    expect(await askedByAGrid()).toBe(0);
    vi.setSystemTime(Date.now() + SERVER_LIST_FRESH_MS + 1);
    expect(await askedByAGrid()).toBe(1);
  });

  it('a list of somebody else in its place is asked for each time', async () => {
    linksFake.scriptPublicPageData(DATA);
    keepServerList();
    queryClient
      .get()
      .setQueryData(KEY, { pages: [{ items: [], nextCursor: null }], pageParams: [undefined] });
    expect(await askedByAGrid()).toBe(1);
  });

  it('puts the page where the grid without a filter reads its first one', () => {
    linksFake.scriptPublicPageData(DATA);
    keepServerList();
    expect(kept()).toEqual({ pages: [PAGE], pageParams: [undefined] });
  });

  it('puts the topics where Explore reads them, and leaves those that are there', () => {
    linksFake.scriptPublicPageData(DATA);
    keepServerList();
    const topics = () => queryClient.get().getQueryData(getListIssuesQueryKey());
    expect(topics()).toEqual({ items: ISSUES, nextCursor: null });
    const before = { items: [], nextCursor: null };
    queryClient.get().setQueryData(getListIssuesQueryKey(), before);
    resetPublicPageDataForTests();
    keepServerList();
    expect(topics()).toEqual(before);
  });

  it('leaves a list that is there already', () => {
    const before = { pages: [{ items: [], nextCursor: null }], pageParams: [undefined] };
    queryClient.get().setQueryData(KEY, before);
    linksFake.scriptPublicPageData(DATA);
    keepServerList();
    expect(kept()).toEqual(before);
  });

  it('does nothing where the page carried no list, and takes one page once', () => {
    keepServerList();
    expect(kept()).toBeUndefined();
    resetPublicPageDataForTests();
    linksFake.scriptPublicPageData(DATA);
    keepServerList();
    queryClient.get().clear();
    // Explore opened again later asks for itself.
    keepServerList();
    expect(kept()).toBeUndefined();
  });
});
