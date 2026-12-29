import { ApiError } from '@citizenrun/shared';
import {
  getGetOfficeQueryKey,
  getGetPostQueryKey,
  getListOfficesInfiniteQueryKey,
  getListOfficesQueryKey,
  getListUserPostsInfiniteQueryKey,
} from '@citizenrun/shared/api';
import type { Page, PostView } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import type { InfiniteData, QueryClient, QueryFilters, QueryKey } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { repostCachePlaces, repostInvalidations } from '@/lib/optimistic-repost';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';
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
      field: () => 'office:follow',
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

  type Press = { id: string; following: boolean };

  /** Follows of the offices in the list, whose requests wait until the test answers them, in press order. */
  function mountPresses() {
    const answers: ((ok: boolean) => void)[] = [];
    const patchOne = (office: CachedOffice, { id, following }: Press): CachedOffice =>
      office.id === id ? { ...office, viewer: { ...office.viewer, following } } : office;
    const hook = renderHookWithClient(() =>
      useOptimisticToggle<Press>({
        mutationFn: () =>
          new Promise<unknown>((resolve, reject) => {
            answers.push((ok) => {
              if (ok) resolve({});
              else reject(new ApiError('internal'));
            });
          }),
        action: ({ following }) => (following ? 'follow' : 'unfollow'),
        field: ({ id }) => `office:${id}:follow`,
        places: (press) => [
          {
            filters: { queryKey: LIST },
            patch: (data) => {
              const page = data as CachedPage; // the page shape this test caches
              return { ...page, items: page.items.map((office) => patchOne(office, press)) };
            },
          },
        ],
        invalidate: () => [],
      }),
    );
    hook.client.setQueryData(LIST, { items: [OTHER, OFFICE], nextCursor: null });
    return {
      list: () =>
        hook.client.getQueryData<CachedPage>(LIST)?.items.map((each) => each.viewer.following),
      press: async (press: Press, count: number) => {
        act(() => {
          hook.result.current.toggle(press);
        });
        await waitFor(() => {
          expect(answers).toHaveLength(count);
        });
      },
      answer: async (index: number, ok: boolean) => {
        await act(async () => {
          answers[index]?.(ok);
          await Promise.resolve();
        });
      },
    };
  }

  it('a refused follow does not undo the unfollow pressed after it', async () => {
    const { list, press, answer } = mountPresses();
    await press({ id: OFFICE.id, following: true }, 1);
    await press({ id: OFFICE.id, following: false }, 2);
    expect(list()).toEqual([false, false]);
    await answer(1, true);
    await answer(0, false);
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(list()).toEqual([false, false]);
  });

  it('both refused, in any order, leave what stood before the first press', async () => {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      failures.length = 0;
      const { list, press, answer } = mountPresses();
      await press({ id: OFFICE.id, following: true }, 1);
      await press({ id: OFFICE.id, following: false }, 2);
      for (const index of order) await answer(index, false);
      await waitFor(() => {
        expect(failures).toHaveLength(2);
      });
      expect(list()).toEqual([false, false]);
      queryClientFake.reset();
    }
  });

  it('the answer for one office of a list settles nothing of another', async () => {
    const { list, press, answer } = mountPresses();
    await press({ id: OTHER.id, following: true }, 1);
    await press({ id: OFFICE.id, following: true }, 2);
    expect(list()).toEqual([true, true]);
    await answer(1, true);
    await answer(0, false);
    await waitFor(() => {
      expect(list()).toEqual([false, true]);
    });
  });
});

describe('the repost toggle', () => {
  const idOf = (number: number): string =>
    `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
  const repostUser = (number: number) =>
    fixtureUser({ id: idOf(number), handle: `test_repost_${String(number)}` });
  const repostPost = (number: number, overrides: Partial<PostView> = {}): PostView =>
    fixturePost({ id: idOf(number), ...overrides });
  const ORIGINAL = repostPost(60, { author: repostUser(61) });
  const REPOST: PostView = repostPost(62, {
    kind: 'repost',
    author: repostUser(63),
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
        field: ({ postId }) => `post:${postId}:repost`,
        places: ({ postId, reposted }) => repostCachePlaces(postId, reposted),
        invalidate: () => repostInvalidations(),
        ...(errorToast === undefined ? {} : { errorToast }),
      }),
    );
    const grid: InfiniteData<Page<PostView>, string | undefined> = {
      pages: [{ items: [ORIGINAL, repostPost(64)], nextCursor: null }],
      pageParams: [undefined],
    };
    hook.client.setQueryData(DETAIL, ORIGINAL);
    hook.client.setQueryData(REPOST_DETAIL, REPOST);
    hook.client.setQueryData(GRID, grid);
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

  /** The original's viewer flag and count in the detail and the grid. */
  function places(client: QueryClient): [boolean, number][] {
    const detail = client.getQueryData<PostView>(DETAIL);
    const grid = client.getQueryData<InfiniteData<Page<PostView>>>(GRID)?.pages[0]?.items[0];
    return [detail, grid].map((post) => [
      post?.viewer.reposted ?? false,
      post?.counts.reposts ?? -1,
    ]);
  }

  const BEFORE: [boolean, number] = [false, ORIGINAL.counts.reposts];
  const AFTER: [boolean, number] = [true, ORIGINAL.counts.reposts + 1];

  it('a repost toggle patches the detail and a grid at once', async () => {
    const { hook } = mountRepost();
    expect(places(hook.client)).toEqual([BEFORE, BEFORE]);

    act(() => {
      hook.result.current.toggle({ postId: ORIGINAL.id, reposted: true });
    });

    await waitFor(() => {
      expect(places(hook.client)).toEqual([AFTER, AFTER]);
    });
    expect(hook.result.current.pending).toBe(true);
    // The grid's other post keeps its identity.
    const grid = hook.client.getQueryData<InfiniteData<Page<PostView>>>(GRID);
    expect(grid?.pages[0]?.items[1]?.id).toBe(repostPost(64).id);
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
      expect(places(hook.client)).toEqual([AFTER, AFTER]);
    });
    await settle(false);
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(places(hook.client)).toEqual([BEFORE, BEFORE]);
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
      expect(places(hook.client)).toEqual([AFTER, AFTER]);
    });
    await settle(false);
    await waitFor(() => {
      expect(places(hook.client)).toEqual([BEFORE, BEFORE]);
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

  it('settling reads the post and its grid again', async () => {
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
    expect(failures).toEqual([]);
  });
});
