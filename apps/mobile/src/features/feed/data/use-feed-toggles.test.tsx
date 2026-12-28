import type { FeedItem, OfficeSummary, Page, PostView, SuggestionView } from '@citizenrun/shared';
import { getListSuggestionsQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setFeedEventSink } from '@/lib/navigation';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import {
  deadlineItem,
  fixtureFeedData,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPerson,
  fixtureFeedPost,
  fixtureFeedUser,
  fixtureFeedUuid,
  issueSpotlightItem,
  newFilingItem,
  officeSuggestion,
  postItem,
  repostItem,
  userSuggestion,
  runAgainstItem,
} from '@/lib/optimistic-feed.fixtures';
import { applyFeedPatch, feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useAsideSuggestions } from './use-aside';
import { useFeed } from './use-feed';
import { useFeedToggles } from './use-feed-toggles';
import { useHideFeedItem } from './use-hide-feed-item';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The post and profile features' indexes also export their screens. react-native-safe-area-context
// 5.11.1 and react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone
// files; the module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a data hook test loads no asset');
  },
}));

const OFFICE = fixtureFeedOffice(50);
const OTHER = fixtureFeedOffice(51);
const AUTHOR = fixtureFeedUser(52);
const POST = fixtureFeedPost(53, { author: AUTHOR });
const FEED_PATH = '/v1/feed';
const FOLLOW_PATH = `/v1/offices/${OFFICE.id}/follow`;
const BOOKMARK_PATH = `/v1/offices/${OFFICE.id}/bookmark`;
const LIKE_PATH = `/v1/posts/${POST.id}/like`;
const USER_FOLLOW_PATH = `/v1/users/${AUTHOR.id}/follow`;
const SUGGESTIONS_KEY = getListSuggestionsQueryKey({ limit: 3 });

const OFFICE_ITEM = runAgainstItem(0, OFFICE);
const FEED_PAGE = fixtureFeedPage([
  OFFICE_ITEM,
  postItem(1, POST),
  issueSpotlightItem(2, [OTHER, OFFICE, fixtureFeedOffice(54)]),
  deadlineItem(3, OTHER),
]);
const SUGGESTIONS: Page<SuggestionView> = { items: [officeSuggestion(OFFICE)], nextCursor: null };
const SECOND_POST = fixtureFeedPost(55, { author: AUTHOR });
const NEXT_PAGE = fixtureFeedPage([postItem(4, SECOND_POST)]);
const HIDE_TARGET = {
  snapshotId: FEED_PAGE.snapshotId,
  position: 0,
  itemKey: OFFICE_ITEM.key,
};
const HIDE: StubRoute = {
  method: 'POST',
  path: '/v1/feed/hide',
  reply: { kind: 'empty', status: 204 },
};

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

function serve(routes: readonly StubRoute[]): void {
  stub.use([...routes, { method: 'GET', path: FEED_PATH, reply: json(200, FEED_PAGE) }]);
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  failures.length = 0;
  unsubscribe = subscribeOptimisticFailures((failure) => failures.push(failure));
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

/** The feed as Home reads it, its toggles, and the right column's suggestions in the cache. */
async function mount() {
  const hook = renderHookWithClient(() => ({
    feed: useFeed(),
    toggles: useFeedToggles(),
    ...useHideFeedItem(),
  }));
  await waitFor(() => {
    expect(hook.result.current.feed.pages).toHaveLength(1);
  });
  hook.client.setQueryData(SUGGESTIONS_KEY, SUGGESTIONS);
  return hook;
}

type Hook = Pick<Awaited<ReturnType<typeof mount>>, 'client'>;

function items(hook: Hook): FeedItem[] {
  const data = hook.client.getQueryData<FeedInfiniteData>(feedQueryKey());
  return (data?.pages ?? []).flatMap((page) => page.items);
}

/** The office's viewer flags in every card of the cached feed that holds it. */
function officeViewers(hook: Hook, officeId: string): OfficeSummary['viewer'][] {
  return items(hook).flatMap((item) => {
    const offices =
      item.type === 'run_against' || item.type === 'deadline'
        ? [item.office]
        : item.type === 'issue_spotlight'
          ? item.offices
          : [];
    return offices.filter((office) => office.id === officeId).map((office) => office.viewer);
  });
}

function cachedPost(hook: Hook): PostView | undefined {
  const item = items(hook).find((each) => each.type === 'post');
  return item?.type === 'post' ? item.post : undefined;
}

function authorFollows(hook: Hook): boolean[] {
  return items(hook).flatMap((item) =>
    item.type === 'post' ? [item.post.author.viewer.following] : [],
  );
}

function feedRequests(): number {
  return stub.requests.filter((request) => request.path === FEED_PATH).length;
}

/** Holds matching answers until the returned function is called; each request is recorded when sent. */
function holdRequests(path?: string): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const response = stubbed(input, init);
    const url = input instanceof Request ? input.url : String(input);
    return path === undefined || url.endsWith(path) ? gate.then(() => response) : response;
  });
  return release;
}

describe('useFeedToggles', () => {
  it.each(['pullRefresh', 'reload'] as const)(
    'keeps confirmed edits and accepts new content from a delayed %s',
    async (method) => {
      const replacement = fixtureFeedPage(
        [...FEED_PAGE.items, ...NEXT_PAGE.items],
        null,
        fixtureFeedUuid(56),
      );
      serve([
        {
          method: 'GET',
          path: FEED_PATH,
          reply: (_, index) => json(200, index ? replacement : FEED_PAGE),
        },
        { method: 'POST', path: USER_FOLLOW_PATH, reply: json(200, { following: true }) },
        { method: 'POST', path: LIKE_PATH, reply: json(200, { liked: true, likeCount: 27 }) },
        HIDE,
      ]);
      const hook = await mount();
      const release = holdRequests(method === 'reload' ? FEED_PATH : '?refresh=1');
      act(() => {
        hook.result.current.feed[method]();
      });
      await waitFor(() => {
        expect(feedRequests()).toBe(2);
      });
      await act(async () => {
        hook.result.current.toggles.toggleUserFollow(AUTHOR);
        hook.result.current.toggles.toggleLike(POST);
        applyFeedPatch(hook.client, { entity: 'office', id: OFFICE.id, running: true });
        await expect(hook.result.current.hide(HIDE_TARGET)).resolves.toEqual({ ok: true });
      });
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      release();
      await waitFor(() => {
        expect(hook.result.current.feed.pages[0]?.snapshotId).toBe(replacement.snapshotId);
      });
      expect(items(hook).map((item) => item.key)).not.toContain(HIDE_TARGET.itemKey);
      expect(authorFollows(hook)).toEqual([true, true]);
      expect(cachedPost(hook)).toMatchObject({ viewer: { liked: true }, counts: { likes: 27 } });
      expect(officeViewers(hook, OFFICE.id).map((v) => v.running)).toEqual([true]);
      expect(feedRequests()).toBe(2);
    },
  );

  it('rolls a pending like back to the replacement page count without undoing a hide', async () => {
    const updated = { ...POST, counts: { ...POST.counts, likes: 39 } };
    serve([
      {
        method: 'GET',
        path: FEED_PATH,
        reply: (_, index) =>
          json(
            200,
            index
              ? fixtureFeedPage([OFFICE_ITEM, postItem(1, updated)], null, fixtureFeedUuid(57))
              : FEED_PAGE,
          ),
      },
      { method: 'POST', path: LIKE_PATH, reply: apiError(500, 'internal') },
      HIDE,
    ]);
    const hook = await mount();
    const release = holdRequests(LIKE_PATH);
    act(() => {
      hook.result.current.toggles.toggleLike(POST);
    });
    await waitFor(() => {
      expect(cachedPost(hook)?.viewer.liked).toBe(true);
    });
    act(() => {
      hook.result.current.feed.reload();
    });
    await waitFor(() => {
      expect(cachedPost(hook)?.counts.likes).toBe(40);
    });
    await act(async () => {
      await hook.result.current.hide(HIDE_TARGET);
    });
    release();
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(items(hook)).toEqual([postItem(1, updated)]);
  });

  it.each(['pending', 'confirmed', 'failed'] as const)(
    'reconciles the same author on another post when the follow is %s',
    async (order) => {
      serve([
        {
          method: 'GET',
          path: FEED_PATH,
          reply: (_, index) => json(200, index ? NEXT_PAGE : { ...FEED_PAGE, nextCursor: 'next' }),
        },
        {
          method: 'POST',
          path: USER_FOLLOW_PATH,
          reply: order === 'failed' ? apiError(500, 'internal') : json(200, { following: true }),
        },
      ]);
      const hook = await mount();
      const release = holdRequests(order === 'confirmed' ? '?cursor=next' : USER_FOLLOW_PATH);
      act(() => {
        if (order === 'confirmed') hook.result.current.feed.fetchNext();
        hook.result.current.toggles.toggleUserFollow(AUTHOR);
      });
      await waitFor(() => {
        expect(authorFollows(hook)).toEqual([true]);
      });
      if (order === 'confirmed') {
        await waitFor(() => {
          expect(hook.client.isMutating()).toBe(0);
        });
        release();
      } else {
        act(() => {
          hook.result.current.feed.fetchNext();
        });
      }
      await waitFor(() => {
        expect(hook.result.current.feed.pages).toHaveLength(2);
      });
      expect(authorFollows(hook)).toEqual([true, true]);
      release();
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      expect(authorFollows(hook)).toEqual(order === 'failed' ? [false, false] : [true, true]);
    },
  );

  it('preserves the failed cursor through local changes until a successful retry', async () => {
    serve([
      {
        method: 'GET',
        path: FEED_PATH,
        reply: (_, index) =>
          index === 1
            ? apiError(429, 'rate_limited')
            : json(200, index ? NEXT_PAGE : { ...FEED_PAGE, nextCursor: 'next' }),
      },
      { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true }) },
      { method: 'POST', path: LIKE_PATH, reply: apiError(500, 'internal') },
      HIDE,
    ]);
    const hook = await mount();
    act(() => {
      hook.result.current.feed.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.feed.query.isFetchNextPageError).toBe(true);
    });
    const error = hook.result.current.feed.query.error;
    const checkError = () => {
      expect(hook.client.getQueryState(feedQueryKey())?.error).toBe(error);
      expect(hook.result.current.feed.query.isFetchNextPageError).toBe(true);
      expect(feedRequests()).toBe(2);
    };
    act(() => {
      hook.result.current.toggles.toggleOfficeFollow(OFFICE);
    });
    await waitFor(() => {
      expect(officeViewers(hook, OFFICE.id)[0]?.following).toBe(true);
    });
    checkError();
    act(() => {
      hook.result.current.toggles.toggleLike(POST);
    });
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    checkError();
    act(() => {
      applyFeedPatch(hook.client, { entity: 'office', id: OFFICE.id, running: true });
    });
    checkError();
    await act(async () => {
      await expect(hook.result.current.hide(HIDE_TARGET)).resolves.toEqual({ ok: true });
    });
    checkError();
    act(() => {
      hook.result.current.feed.retryNext();
    });
    await waitFor(() => {
      expect(hook.result.current.feed.pages).toHaveLength(2);
    });
    expect(hook.result.current.feed.query.isFetchNextPageError).toBe(false);
    expect(hook.result.current.feed.query.error).toBeNull();
    expect(stub.requests.at(-1)?.query).toEqual({ cursor: 'next' });
  });

  it('keeps the newer unfollow across a late follow and cursor, then accepts a fresh read', async () => {
    const followed = { ...AUTHOR, viewer: { ...AUTHOR.viewer, following: true } };
    const page = fixtureFeedPage([postItem(4, { ...SECOND_POST, author: followed })]);
    serve([
      {
        method: 'GET',
        path: FEED_PATH,
        reply: (_, index) => json(200, index ? page : { ...FEED_PAGE, nextCursor: 'next' }),
      },
      { method: 'POST', path: USER_FOLLOW_PATH, reply: json(200, { following: true }) },
      { method: 'DELETE', path: USER_FOLLOW_PATH, reply: json(200, { following: false }) },
    ]);
    const hook = await mount();
    const send = globalThis.fetch;
    const releaseFollow = holdRequests(USER_FOLLOW_PATH);
    act(() => {
      hook.result.current.toggles.toggleUserFollow(AUTHOR);
    });
    await waitFor(() => {
      expect(stub.requests.at(-1)?.method).toBe('POST');
    });
    vi.stubGlobal('fetch', send);
    const releasePage = holdRequests('?cursor=next');
    act(() => {
      hook.result.current.feed.fetchNext();
      hook.result.current.toggles.toggleUserFollow(followed);
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(1);
      expect(authorFollows(hook)).toEqual([false]);
    });
    releaseFollow();
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });
    releasePage();
    await waitFor(() => {
      expect(authorFollows(hook)).toEqual([false, false]);
    });
    act(hook.result.current.feed.reload);
    await waitFor(() => {
      expect(authorFollows(hook)).toEqual([true]);
    });
  });

  it('a follow patches the feed at once and sends E-OFF-04', async () => {
    serve([{ method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true }) }]);
    const hook = await mount();
    const release = holdRequests();

    act(() => {
      hook.result.current.toggles.toggleOfficeFollow(OFFICE);
    });

    await waitFor(() => {
      expect(officeViewers(hook, OFFICE.id).map((viewer) => viewer.following)).toEqual([
        true,
        true,
      ]);
    });
    const suggestion = hook.client.getQueryData<Page<SuggestionView>>(SUGGESTIONS_KEY)?.items[0];
    expect(suggestion?.targetType === 'office' && suggestion.office.viewer.following).toBe(true);
    await waitFor(() => {
      expect(stub.requests.at(-1)).toMatchObject({ method: 'POST', path: FOLLOW_PATH });
    });

    release();
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });
    expect(officeViewers(hook, OFFICE.id).map((viewer) => viewer.following)).toEqual([true, true]);
    expect(officeViewers(hook, OTHER.id).map((viewer) => viewer.following)).toEqual([false, false]);
    expect(failures).toEqual([]);
  });

  it.each([false, true])('does not restore cleared queries (replacement %s)', async (replace) => {
    serve([{ method: 'POST', path: FOLLOW_PATH, reply: apiError(500, 'internal') }]);
    const hook = await mount();
    const release = holdRequests();
    act(() => {
      hook.result.current.toggles.toggleOfficeFollow(OFFICE);
    });
    await waitFor(() => {
      expect(stub.requests.at(-1)?.path).toBe(FOLLOW_PATH);
    });
    const mutation = hook.client.getMutationCache().getAll()[0];
    hook.unmount();
    hook.client.clear();
    const feed = replace ? fixtureFeedData([fixtureFeedPage([])]) : undefined;
    const suggestions = replace ? { items: [], nextCursor: null } : undefined;
    if (replace) {
      hook.client.setQueryData(feedQueryKey(), feed);
      hook.client.setQueryData(SUGGESTIONS_KEY, suggestions);
    }
    release();
    await waitFor(() => {
      expect(mutation?.state.status).toBe('error');
    });
    expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
    expect(hook.client.getQueryData(SUGGESTIONS_KEY)).toBe(suggestions);
    expect(failures).toEqual([]);
  });

  it('rolls back only the failed follow after a bookmark and a new page', async () => {
    serve([
      { method: 'POST', path: FOLLOW_PATH, reply: apiError(500, 'internal') },
      { method: 'POST', path: BOOKMARK_PATH, reply: json(200, { bookmarked: true }) },
      {
        method: 'GET',
        path: FEED_PATH,
        reply: (_, index) =>
          json(
            200,
            index
              ? fixtureFeedPage([deadlineItem(4, OTHER)])
              : { ...FEED_PAGE, nextCursor: 'next' },
          ),
      },
    ]);
    const hook = await mount();
    const release = holdRequests(FOLLOW_PATH);
    act(() => {
      hook.result.current.toggles.toggleOfficeFollow(OFFICE);
    });
    await waitFor(() => {
      expect(stub.requests.at(-1)?.path).toBe(FOLLOW_PATH);
    });
    act(() => {
      hook.result.current.toggles.toggleOfficeBookmark(OFFICE);
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(1);
    });
    act(() => {
      hook.result.current.feed.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.feed.pages).toHaveLength(2);
    });
    const second = hook.result.current.feed.pages[1];
    release();
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(hook.result.current.feed.pages[1]).toBe(second);
    for (const viewer of officeViewers(hook, OFFICE.id)) {
      expect(viewer).toMatchObject({ following: false, bookmarked: true });
    }
    expect(hook.client.getQueryData(SUGGESTIONS_KEY)).toMatchObject({
      items: [{ office: { viewer: { following: false, bookmarked: true } } }],
    });
  });

  it('allows an initial feed read to finish during an aside follow', async () => {
    serve([
      {
        method: 'GET',
        path: '/v1/suggestions',
        reply: json(200, { items: [userSuggestion(AUTHOR)], nextCursor: null }),
      },
      { method: 'POST', path: USER_FOLLOW_PATH, reply: json(200, { following: true }) },
    ]);
    const release = holdRequests(FEED_PATH);
    const hook = renderHookWithClient(() => ({
      feed: useFeed(),
      toggles: useFeedToggles(),
      aside: useAsideSuggestions(true),
    }));
    await waitFor(() => {
      expect(hook.result.current.aside.status).toBe('ready');
    });
    act(() => {
      hook.result.current.toggles.toggleUserFollow(AUTHOR);
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });
    release();
    await waitFor(() => {
      expect(hook.result.current.feed.pages).toHaveLength(1);
    });
    expect(feedRequests()).toBe(1);
    expect(cachedPost(hook)?.author.viewer.following).toBe(true);
  });

  it.each(['follow', 'running'])(
    'resumes a cursor interrupted in the same turn by %s',
    async (action) => {
      serve([
        {
          method: 'GET',
          path: FEED_PATH,
          reply: (_, index) =>
            json(200, index ? fixtureFeedPage([]) : { ...FEED_PAGE, nextCursor: 'next' }),
        },
        { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true }) },
      ]);
      const hook = await mount();
      const release = holdRequests('?cursor=next');
      act(() => {
        hook.result.current.feed.fetchNext();
        if (action === 'running')
          applyFeedPatch(hook.client, { entity: 'office', id: OFFICE.id, running: true });
        else hook.result.current.toggles.toggleOfficeFollow(OFFICE);
      });
      await waitFor(() => {
        expect(feedRequests()).toBe(3);
      });
      release();
      await waitFor(() => {
        expect(hook.result.current.feed.pages).toHaveLength(2);
      });
      const field = action === 'running' ? 'running' : 'following';
      expect(officeViewers(hook, OFFICE.id).map((viewer) => viewer[field])).toEqual([true, true]);
      expect(feedRequests()).toBe(3);
    },
  );

  it.each([true, false])(
    'applies a repeated liked=%s once and reconciles the server count',
    async (liked) => {
      const post = { ...POST, viewer: { ...POST.viewer, liked: !liked } };
      serve([
        {
          method: 'GET',
          path: FEED_PATH,
          reply: json(200, fixtureFeedPage([postItem(0, post), repostItem(1, post, [AUTHOR])])),
        },
        {
          method: liked ? 'POST' : 'DELETE',
          path: LIKE_PATH,
          reply: json(200, { liked, likeCount: 19 }),
        },
      ]);
      const hook = await mount();
      const release = holdRequests();
      act(() => {
        hook.result.current.toggles.toggleLike(post);
        hook.result.current.toggles.toggleLike(post);
      });
      await waitFor(() => {
        expect(stub.requests.filter((r) => r.path === LIKE_PATH)).toHaveLength(2);
      });
      const copies = () =>
        items(hook).map((item) =>
          item.type === 'post' ? item.post : item.type === 'repost' ? item.original : null,
        );
      const expected = post.counts.likes + (liked ? 1 : -1);
      expect(copies().map((p) => p?.counts.likes)).toEqual([expected, expected]);
      release();
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      for (const copy of copies())
        expect(copy).toMatchObject({ viewer: { liked }, counts: { likes: 19 } });
    },
  );

  it('keeps the newer like when an older identical request fails', async () => {
    serve([
      {
        method: 'POST',
        path: LIKE_PATH,
        reply: (_, index) =>
          index ? json(200, { liked: true, likeCount: 13 }) : apiError(500, 'internal'),
      },
    ]);
    const hook = await mount();
    const stubbed = globalThis.fetch;
    const release = holdRequests();
    act(() => {
      hook.result.current.toggles.toggleLike(POST);
    });
    await waitFor(() => {
      expect(stub.requests.at(-1)?.path).toBe(LIKE_PATH);
    });
    vi.stubGlobal('fetch', stubbed);
    act(() => {
      hook.result.current.toggles.toggleLike(POST);
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(1);
    });
    release();
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(cachedPost(hook)).toMatchObject({ viewer: { liked: true }, counts: { likes: 13 } });
  });

  it('a failed like restores the feed and shows the toast', async () => {
    serve([{ method: 'POST', path: LIKE_PATH, reply: apiError(500, 'internal') }]);
    const hook = await mount();

    act(() => {
      hook.result.current.toggles.toggleLike(POST);
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'like', code: 'internal' });
    expect(cachedPost(hook)?.viewer.liked).toBe(false);
    expect(cachedPost(hook)?.counts.likes).toBe(POST.counts.likes);
    expect(stub.requests.filter((request) => request.path === LIKE_PATH)).toHaveLength(1);
  });

  it('markRunning sets running on every card of the office and sends nothing', async () => {
    serve([]);
    const hook = await mount();
    const before = stub.requests.length;

    act(() => {
      applyFeedPatch(hook.client, { entity: 'office', id: OFFICE.id, running: true });
    });

    expect(officeViewers(hook, OFFICE.id).map((viewer) => viewer.running)).toEqual([true, true]);
    expect(officeViewers(hook, OTHER.id).map((viewer) => viewer.running)).toEqual([false, false]);
    const suggestion = hook.client.getQueryData<Page<SuggestionView>>(SUGGESTIONS_KEY)?.items[0];
    expect(suggestion?.targetType === 'office' && suggestion.office.viewer.running).toBe(true);
    await act(async () => {
      await Promise.resolve();
    });
    expect(stub.requests).toHaveLength(before);
  });

  it('the toggles queue no feed event', async () => {
    serve([
      { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true }) },
      { method: 'POST', path: LIKE_PATH, reply: json(200, { liked: true, likeCount: 13 }) },
    ]);
    const sink = vi.fn();
    const clear = setFeedEventSink(sink);
    const hook = await mount();

    act(() => {
      hook.result.current.toggles.toggleOfficeFollow(OFFICE);
      hook.result.current.toggles.toggleLike(POST);
      applyFeedPatch(hook.client, { entity: 'office', id: OFFICE.id, running: true });
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });

    clear();
    expect(sink).not.toHaveBeenCalled();
    expect(stub.requests.filter((request) => request.path.startsWith('/v1/feed/'))).toEqual([]);
  });

  describe('person follows', () => {
    const PERSON = fixtureFeedPerson(60);
    const PERSON_PATH = `/v1/people/${PERSON.id}/follow`;

    /** The feed whose one item is a new filing for the person, followed or not. */
    function filingFeed(following: boolean): StubRoute {
      const person = { ...PERSON, viewer: { following } };
      return {
        method: 'GET',
        path: FEED_PATH,
        reply: json(200, fixtureFeedPage([newFilingItem(0, OFFICE, person)])),
      };
    }

    function filedPersonFollows(hook: Hook): boolean[] {
      return items(hook).flatMap((item) =>
        item.type === 'new_filing' ? [item.candidacy.person.viewer.following] : [],
      );
    }

    function personRequests() {
      return stub.requests.filter((request) => request.path === PERSON_PATH);
    }

    it('follows a person through the optimistic helper', async () => {
      serve([filingFeed(false), { method: 'POST', path: PERSON_PATH, reply: json(200, {}) }]);
      const hook = await mount();
      const release = holdRequests(PERSON_PATH);

      act(() => {
        hook.result.current.toggles.togglePersonFollow(PERSON);
      });

      await waitFor(() => {
        expect(filedPersonFollows(hook)).toEqual([true]);
      });
      await waitFor(() => {
        expect(personRequests()).toHaveLength(1);
      });
      expect(personRequests()[0]?.method).toBe('POST');
      // Before the answer: the request is held, the card already reads followed.
      expect(hook.client.isMutating()).toBe(1);
      release();
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      expect(filedPersonFollows(hook)).toEqual([true]);
      expect(feedRequests()).toBe(1);
      expect(hook.client.getQueryState(feedQueryKey())?.isInvalidated).toBe(false);
      expect(failures).toEqual([]);
    });

    it('unfollows a followed person', async () => {
      serve([filingFeed(true), { method: 'DELETE', path: PERSON_PATH, reply: json(200, {}) }]);
      const hook = await mount();

      act(() => {
        hook.result.current.toggles.togglePersonFollow({ ...PERSON, viewer: { following: true } });
      });

      await waitFor(() => {
        expect(personRequests()).toHaveLength(1);
      });
      expect(personRequests()[0]?.method).toBe('DELETE');
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      expect(filedPersonFollows(hook)).toEqual([false]);
    });

    it('restores on failure', async () => {
      serve([
        filingFeed(false),
        { method: 'POST', path: PERSON_PATH, reply: apiError(500, 'internal') },
      ]);
      const hook = await mount();

      act(() => {
        hook.result.current.toggles.togglePersonFollow(PERSON);
      });

      await waitFor(() => {
        expect(failures).toHaveLength(1);
      });
      expect(failures[0]).toMatchObject({ action: 'follow', code: 'internal' });
      expect(filedPersonFollows(hook)).toEqual([false]);
      expect(feedRequests()).toBe(1);
    });
  });

  it('the feed and suggestions are never invalidated on settle', async () => {
    serve([
      { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true }) },
      { method: 'POST', path: BOOKMARK_PATH, reply: json(200, { bookmarked: true }) },
      { method: 'POST', path: LIKE_PATH, reply: json(200, { liked: true, likeCount: 13 }) },
      { method: 'POST', path: USER_FOLLOW_PATH, reply: json(200, { following: true }) },
    ]);
    const hook = await mount();

    act(() => {
      hook.result.current.toggles.toggleOfficeFollow(OFFICE);
      hook.result.current.toggles.toggleOfficeBookmark(OFFICE);
      hook.result.current.toggles.toggleLike(POST);
      hook.result.current.toggles.toggleUserFollow(AUTHOR);
    });
    await waitFor(() => {
      expect(stub.requests.filter((request) => request.method === 'POST')).toHaveLength(4);
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(hook.client.getQueryState(feedQueryKey())?.isInvalidated).toBe(false);
    expect(hook.client.getQueryState(SUGGESTIONS_KEY)?.isInvalidated).toBe(false);
    expect(feedRequests()).toBe(1);
    expect(failures).toEqual([]);
    // Every change is still in the cached feed.
    expect(officeViewers(hook, OFFICE.id)[0]).toMatchObject({ following: true, bookmarked: true });
    expect(cachedPost(hook)?.viewer.liked).toBe(true);
    expect(cachedPost(hook)?.author.viewer.following).toBe(true);
  });
});
