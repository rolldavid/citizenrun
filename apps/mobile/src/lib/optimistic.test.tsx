import { ApiError } from '@citizenrun/shared';
import {
  getGetOfficeQueryKey,
  getGetPostQueryKey,
  getListOfficesInfiniteQueryKey,
  getListOfficesQueryKey,
  getListSuggestionsQueryKey,
  getListUserPostsInfiniteQueryKey,
} from '@citizenrun/shared/api';
import type { FeedItem, Page, PostView, SuggestionView } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import type { InfiniteData, QueryClient, QueryFilters, QueryKey } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import {
  deadlineItem,
  fixtureFeedData,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPost,
  fixtureFeedUser,
  officeSuggestion,
  postItem,
  repostItem,
  runAgainstItem,
} from '@/lib/optimistic-feed.fixtures';
import { repostCachePlaces, repostInvalidations } from '@/lib/optimistic-repost';
import { feedCachePlaces, feedQueryKey, suggestionsQueryKeyPrefix } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useOptimisticToggle } from './optimistic';
import type { CachePlace } from './optimistic';

// The helper with one office as it may sit in the cache: by slug, by id, in a list page and in
// the pages of an infinite list. The places and the patch are this test's own.

type Viewer = { following: boolean; bookmarked: boolean };
type CachedOffice = { id: string; slug: string; viewer: Viewer };
type CachedPage = { items: CachedOffice[]; nextCursor: string | null };
type CachedPages = { pages: CachedPage[]; pageParams: unknown[] };

const OFFICE: CachedOffice = {
  id: '01890000-0000-7000-8000-000000000101',
  slug: 'county-treasurer-wren',
  viewer: { following: false, bookmarked: false },
};
const OTHER: CachedOffice = {
  id: '01890000-0000-7000-8000-000000000199',
  slug: 'other',
  viewer: { following: false, bookmarked: false },
};

const BY_SLUG = getGetOfficeQueryKey(OFFICE.slug);
const BY_ID = getGetOfficeQueryKey(OFFICE.id);
const LIST = getListOfficesQueryKey();
const PAGES = getListOfficesInfiniteQueryKey();

const OFFICES: QueryFilters = {
  predicate: (query) => {
    const [first, second] = query.queryKey;
    const path = first === 'infinite' ? second : first;
    return typeof path === 'string' && path.startsWith('/v1/offices');
  },
};

function setFollowing(value: unknown, following: boolean): unknown {
  const patchOne = (office: CachedOffice): CachedOffice =>
    office.id === OFFICE.id ? { ...office, viewer: { ...office.viewer, following } } : office;
  const patchPage = (page: CachedPage): CachedPage => ({
    ...page,
    items: page.items.map(patchOne),
  });
  if (typeof value !== 'object' || value === null) return value;
  if ('pages' in value) {
    const pages = value as CachedPages; // the infinite shape this test caches
    return { ...pages, pages: pages.pages.map(patchPage) };
  }
  if ('items' in value) return patchPage(value as CachedPage); // the page shape this test caches
  return patchOne(value as CachedOffice); // the office shape this test caches
}

const PLACES: readonly CachePlace[] = [
  { filters: OFFICES, patch: (data) => setFollowing(data, true) },
];

function seed(client: QueryClient): void {
  client.setQueryData(BY_SLUG, OFFICE);
  client.setQueryData(BY_ID, OFFICE);
  client.setQueryData(LIST, { items: [OTHER, OFFICE], nextCursor: null });
  client.setQueryData(PAGES, {
    pages: [
      { items: [OFFICE], nextCursor: 'next' },
      { items: [OTHER], nextCursor: null },
    ],
    pageParams: [undefined, 'next'],
  });
}

function followingIn(client: QueryClient): boolean[] {
  const pages = client.getQueryData<CachedPages>(PAGES);
  return [
    client.getQueryData<CachedOffice>(BY_SLUG)?.viewer.following,
    client.getQueryData<CachedOffice>(BY_ID)?.viewer.following,
    client.getQueryData<CachedPage>(LIST)?.items[1]?.viewer.following,
    pages?.pages[0]?.items[0]?.viewer.following,
  ].map((each) => each === true);
}

function snapshotOf(client: QueryClient): unknown[] {
  return [BY_SLUG, BY_ID, LIST, PAGES].map((key: QueryKey) => client.getQueryData(key));
}

const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(() => {
  failures.length = 0;
  unsubscribe = subscribeOptimisticFailures((failure) => failures.push(failure));
});

afterEach(() => {
  unsubscribe();
  queryClientFake.reset();
});

function mount(
  mutationFn: () => Promise<unknown>,
  invalidate: readonly QueryFilters[] = [OFFICES],
) {
  return renderHookWithClient(() =>
    useOptimisticToggle<null>({
      mutationFn,
      action: () => 'follow',
      places: () => PLACES,
      invalidate: () => invalidate,
    }),
  );
}

describe('useOptimisticToggle', () => {
  it('patches every place at once', async () => {
    const hook = mount(() => new Promise<never>(() => undefined));
    seed(hook.client);
    const otherInList = hook.client.getQueryData<CachedPage>(LIST)?.items[0];
    const untouchedPage = hook.client.getQueryData<CachedPages>(PAGES)?.pages[1];

    act(() => {
      hook.result.current.toggle(null);
    });

    await waitFor(() => {
      expect(followingIn(hook.client)).toEqual([true, true, true, true]);
    });
    expect(hook.result.current.pending).toBe(true);
    expect(hook.client.getQueryData<CachedPage>(LIST)?.items[0]).toBe(otherInList);
    expect(hook.client.getQueryData<CachedPages>(PAGES)?.pages[1]?.items).toBe(
      untouchedPage?.items,
    );
    expect(failures).toEqual([]);
  });

  it('puts everything back and reports on failure', async () => {
    const hook = mount(() => Promise.reject(new ApiError('daily_limit_reached')));
    seed(hook.client);
    const before = snapshotOf(hook.client);

    act(() => {
      hook.result.current.toggle(null);
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(snapshotOf(hook.client)).toEqual(before);
    expect(failures[0]).toMatchObject({ action: 'follow', code: 'daily_limit_reached' });
  });

  it('a network failure reports unavailable', async () => {
    const hook = mount(() => Promise.reject(new TypeError('Failed to fetch')));
    seed(hook.client);

    act(() => {
      hook.result.current.toggle(null);
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'follow', code: 'unavailable' });
  });

  it('an offline press rolls back at once', async () => {
    onlineManager.setOnline(false);
    let called = 0;
    const hook = mount(() => {
      called += 1;
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    seed(hook.client);
    const before = snapshotOf(hook.client);

    act(() => {
      hook.result.current.toggle(null);
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(called).toBe(1);
    expect(hook.client.getMutationCache().getAll()[0]?.state.isPaused).toBe(false);
    expect(snapshotOf(hook.client)).toEqual(before);
    expect(failures[0]).toMatchObject({ code: 'unavailable' });
  });

  it('cancels in-flight reads and invalidates on settle', async () => {
    let finish: () => void = () => undefined;
    const hook = mount(
      () =>
        new Promise<unknown>((resolve) => {
          finish = () => {
            resolve({ following: true });
          };
        }),
    );
    seed(hook.client);
    let refetchAborted = false;
    // A refetch of the detail that is still running when the toggle is pressed.
    const refetch = hook.client.query({
      queryKey: BY_SLUG,
      queryFn: ({ signal }) =>
        new Promise<CachedOffice>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            refetchAborted = true;
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
      staleTime: 0,
    });
    // The cancelled read rejects; the test reads the cancellation from the abort signal.
    refetch.catch(() => undefined);
    expect(hook.client.getQueryState(BY_SLUG)?.fetchStatus).toBe('fetching');

    act(() => {
      hook.result.current.toggle(null);
    });

    await waitFor(() => {
      expect(followingIn(hook.client)[0]).toBe(true);
    });
    // The running read was cancelled before the patch, so it cannot write the old value back.
    expect(refetchAborted).toBe(true);
    expect(hook.client.getQueryState(BY_SLUG)?.isInvalidated).toBe(false);

    await act(async () => {
      finish();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(hook.client.getQueryState(BY_SLUG)?.isInvalidated).toBe(true);
    });
    expect(hook.client.getQueryState(LIST)?.isInvalidated).toBe(true);
    expect(failures).toEqual([]);
  });

  it('a follow patches the cached feed and restores it on error', async () => {
    const feedOffice = fixtureFeedOffice(1);
    let fail: () => void = () => undefined;
    const hook = renderHookWithClient(() =>
      useOptimisticToggle<null>({
        mutationFn: () =>
          new Promise<never>((_resolve, reject) => {
            fail = () => {
              reject(new ApiError('internal'));
            };
          }),
        action: () => 'follow',
        places: () => [
          ...PLACES,
          ...feedCachePlaces({ entity: 'office', id: feedOffice.id, following: true }),
        ],
        invalidate: () => [OFFICES],
      }),
    );
    seed(hook.client);
    const feed = fixtureFeedData([
      fixtureFeedPage([runAgainstItem(0, feedOffice)], 'next'),
      fixtureFeedPage([deadlineItem(1, feedOffice)]),
    ]);
    const suggestions: Page<SuggestionView> = {
      items: [officeSuggestion(feedOffice)],
      nextCursor: null,
    };
    const suggestionsKey = getListSuggestionsQueryKey({ limit: 3 });
    hook.client.setQueryData(feedQueryKey(), feed);
    hook.client.setQueryData(suggestionsKey, suggestions);
    const feedFollowing = (): boolean[] => {
      const data = hook.client.getQueryData<FeedInfiniteData>(feedQueryKey());
      return (data?.pages ?? []).flatMap((page) =>
        page.items.map((item) =>
          item.type === 'run_against' || item.type === 'deadline'
            ? item.office.viewer.following
            : false,
        ),
      );
    };
    const suggestionFollowing = (): boolean => {
      const first = hook.client.getQueryData<Page<SuggestionView>>(suggestionsKey)?.items[0];
      return first?.targetType === 'office' && first.office.viewer.following;
    };

    act(() => {
      hook.result.current.toggle(null);
    });

    await waitFor(() => {
      expect(feedFollowing()).toEqual([true, true]);
    });
    expect(suggestionFollowing()).toBe(true);
    expect(followingIn(hook.client)).toEqual([true, true, true, true]);

    await act(async () => {
      fail();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(hook.client.getQueryData(feedQueryKey())).toEqual(feed);
    expect(hook.client.getQueryData(suggestionsKey)).toEqual(suggestions);
    // The feed and the suggestions are never invalidated (D-179); the office's other places are.
    await waitFor(() => {
      expect(hook.client.getQueryState(BY_SLUG)?.isInvalidated).toBe(true);
    });
    expect(hook.client.getQueryState(feedQueryKey())?.isInvalidated).toBe(false);
    expect(hook.client.getQueryState(suggestionsKey)?.isInvalidated).toBe(false);
    expect(suggestionsQueryKeyPrefix()).toEqual(getListSuggestionsQueryKey());
  });
});

describe('the repost toggle', () => {
  const ORIGINAL = fixtureFeedPost(60, { author: fixtureFeedUser(61) });
  const REPOST: PostView = fixtureFeedPost(62, {
    kind: 'repost',
    author: fixtureFeedUser(63),
    caption: null,
    media: [],
    mediaCount: 0,
    counts: ORIGINAL.counts,
    viewer: ORIGINAL.viewer,
    repostOf: { ...ORIGINAL, repostOf: null },
  });
  const DETAIL = getGetPostQueryKey(ORIGINAL.id);
  const REPOST_DETAIL = getGetPostQueryKey(REPOST.id);
  const GRID = getListUserPostsInfiniteQueryKey(ORIGINAL.author.handle);
  const SUGGESTIONS = getListSuggestionsQueryKey({ limit: 3 });

  type Vars = { postId: string; reposted: boolean };

  /** A toggle whose request waits until the test settles it. */
  function mountRepost(errorToast?: boolean) {
    let settle: ((ok: boolean) => void) | null = null;
    const hook = renderHookWithClient(() =>
      useOptimisticToggle<Vars>({
        mutationFn: () =>
          new Promise<unknown>((resolve, reject) => {
            settle = (ok) => {
              if (ok) resolve(REPOST);
              else reject(new ApiError('daily_limit_reached'));
            };
          }),
        action: ({ reposted }) => (reposted ? 'repost' : 'unrepost'),
        places: ({ postId, reposted }) => repostCachePlaces(postId, reposted),
        invalidate: () => repostInvalidations(),
        ...(errorToast === undefined ? {} : { errorToast }),
      }),
    );
    const grid: InfiniteData<Page<PostView>, string | undefined> = {
      pages: [{ items: [ORIGINAL, fixtureFeedPost(64)], nextCursor: null }],
      pageParams: [undefined],
    };
    const feedItems: FeedItem[] = [postItem(0, ORIGINAL), repostItem(1, ORIGINAL, [])];
    hook.client.setQueryData(DETAIL, ORIGINAL);
    hook.client.setQueryData(REPOST_DETAIL, REPOST);
    hook.client.setQueryData(GRID, grid);
    hook.client.setQueryData(feedQueryKey(), fixtureFeedData([fixtureFeedPage(feedItems)]));
    hook.client.setQueryData(SUGGESTIONS, { items: [], nextCursor: null });
    return {
      hook,
      settle: async (ok: boolean) => {
        // The request starts after the patch, once the mutation runs.
        await waitFor(() => {
          expect(settle).not.toBeNull();
        });
        await act(async () => {
          settle?.(ok);
          await Promise.resolve();
        });
      },
    };
  }

  /** The original's viewer flag and count in the detail, the grid and both feed items. */
  function places(client: QueryClient): [boolean, number][] {
    const detail = client.getQueryData<PostView>(DETAIL);
    const grid = client.getQueryData<InfiniteData<Page<PostView>>>(GRID)?.pages[0]?.items[0];
    const feed = client.getQueryData<FeedInfiniteData>(feedQueryKey())?.pages[0]?.items ?? [];
    const posts = [
      detail,
      grid,
      ...feed.map((item) =>
        item.type === 'repost' ? item.original : item.type === 'post' ? item.post : undefined,
      ),
    ];
    return posts.map((post) => [post?.viewer.reposted ?? false, post?.counts.reposts ?? -1]);
  }

  const BEFORE: [boolean, number] = [false, ORIGINAL.counts.reposts];
  const AFTER: [boolean, number] = [true, ORIGINAL.counts.reposts + 1];

  it('a repost toggle patches the detail, a grid and the feed at once', async () => {
    const { hook } = mountRepost();
    expect(places(hook.client)).toEqual([BEFORE, BEFORE, BEFORE, BEFORE]);

    act(() => {
      hook.result.current.toggle({ postId: ORIGINAL.id, reposted: true });
    });

    await waitFor(() => {
      expect(places(hook.client)).toEqual([AFTER, AFTER, AFTER, AFTER]);
    });
    expect(hook.result.current.pending).toBe(true);
    // The grid's other post keeps its identity.
    const grid = hook.client.getQueryData<InfiniteData<Page<PostView>>>(GRID);
    expect(grid?.pages[0]?.items[1]?.id).toBe(fixtureFeedPost(64).id);
  });

  it('the detail of a repost URL is patched through repostOf', async () => {
    const { hook } = mountRepost();
    act(() => {
      hook.result.current.toggle({ postId: ORIGINAL.id, reposted: true });
    });
    await waitFor(() => {
      expect(hook.client.getQueryData<PostView>(REPOST_DETAIL)?.repostOf?.viewer.reposted).toBe(
        true,
      );
    });
    const repost = hook.client.getQueryData<PostView>(REPOST_DETAIL);
    expect(repost?.viewer.reposted).toBe(true);
    expect(repost?.counts.reposts).toBe(ORIGINAL.counts.reposts + 1);
    expect(repost?.repostOf?.counts.reposts).toBe(ORIGINAL.counts.reposts + 1);
  });

  it('a failure restores every place and shows the toast with the warning haptic', async () => {
    const { hook, settle } = mountRepost();
    act(() => {
      hook.result.current.toggle({ postId: ORIGINAL.id, reposted: true });
    });
    await waitFor(() => {
      expect(places(hook.client)).toEqual([AFTER, AFTER, AFTER, AFTER]);
    });
    await settle(false);
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(places(hook.client)).toEqual([BEFORE, BEFORE, BEFORE, BEFORE]);
    // The failure the toast host shows, with its warning haptic.
    expect(failures[0]).toMatchObject({ action: 'repost', code: 'daily_limit_reached' });
  });

  it('with errorToast false a failure restores every place and shows no toast and plays no haptic', async () => {
    const { hook, settle } = mountRepost(false);
    let rejected: unknown = null;
    act(() => {
      hook.result.current
        .toggleAsync({ postId: ORIGINAL.id, reposted: true })
        .catch((error: unknown) => {
          rejected = error;
        });
    });
    await waitFor(() => {
      expect(places(hook.client)).toEqual([AFTER, AFTER, AFTER, AFTER]);
    });
    await settle(false);
    await waitFor(() => {
      expect(places(hook.client)).toEqual([BEFORE, BEFORE, BEFORE, BEFORE]);
    });
    await waitFor(() => {
      expect(rejected).toBeInstanceOf(ApiError);
    });
    expect(failures).toEqual([]);
  });

  it('a failed undo reports unrepost', async () => {
    const { hook, settle } = mountRepost();
    act(() => {
      hook.result.current.toggle({ postId: ORIGINAL.id, reposted: false });
    });
    await settle(false);
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'unrepost' });
  });

  it('settling never invalidates the feed or the suggestions query', async () => {
    const { hook, settle } = mountRepost();
    act(() => {
      hook.result.current.toggle({ postId: ORIGINAL.id, reposted: true });
    });
    await waitFor(() => {
      expect(places(hook.client)[0]).toEqual(AFTER);
    });
    await settle(true);
    await waitFor(() => {
      expect(hook.client.getQueryState(DETAIL)?.isInvalidated).toBe(true);
    });
    expect(hook.client.getQueryState(GRID)?.isInvalidated).toBe(true);
    expect(hook.client.getQueryState(feedQueryKey())?.isInvalidated).toBe(false);
    expect(hook.client.getQueryState(SUGGESTIONS)?.isInvalidated).toBe(false);
    // The confirmed repost stays in the feed.
    expect(places(hook.client).slice(2)).toEqual([AFTER, AFTER]);
    expect(failures).toEqual([]);
  });
});
