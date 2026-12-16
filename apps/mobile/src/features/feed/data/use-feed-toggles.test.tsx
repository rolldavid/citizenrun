import type { FeedItem, OfficeSummary, Page, PostView, SuggestionView } from '@citizenrun/shared';
import { getListSuggestionsQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setFeedEventSink } from '@/lib/navigation';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import {
  deadlineItem,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPost,
  fixtureFeedUser,
  issueSpotlightItem,
  officeSuggestion,
  postItem,
  runAgainstItem,
} from '@/lib/optimistic-feed.fixtures';
import { feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useFeed } from './use-feed';
import { useFeedToggles } from './use-feed-toggles';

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

const FEED_PAGE = fixtureFeedPage([
  runAgainstItem(0, OFFICE),
  postItem(1, POST),
  issueSpotlightItem(2, [OTHER, OFFICE, fixtureFeedOffice(54)]),
  deadlineItem(3, OTHER),
]);
const SUGGESTIONS: Page<SuggestionView> = { items: [officeSuggestion(OFFICE)], nextCursor: null };

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

function serve(routes: readonly StubRoute[]): void {
  stub.use([{ method: 'GET', path: FEED_PATH, reply: json(200, FEED_PAGE) }, ...routes]);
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
  const hook = renderHookWithClient(() => ({ feed: useFeed(), toggles: useFeedToggles() }));
  await waitFor(() => {
    expect(hook.result.current.feed.pages).toHaveLength(1);
  });
  hook.client.setQueryData(SUGGESTIONS_KEY, SUGGESTIONS);
  return hook;
}

type Hook = Awaited<ReturnType<typeof mount>>;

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

function feedRequests(): number {
  return stub.requests.filter((request) => request.path === FEED_PATH).length;
}

/** Holds every answer until the returned function is called; each request is recorded when sent. */
function holdRequests(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const response = stubbed(input, init);
    return gate.then(() => response);
  });
  return release;
}

describe('useFeedToggles', () => {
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
      hook.result.current.toggles.markRunning(OFFICE.id);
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
      hook.result.current.toggles.markRunning(OFFICE.id);
    });
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });

    clear();
    expect(sink).not.toHaveBeenCalled();
    expect(stub.requests.filter((request) => request.path.startsWith('/v1/feed/'))).toEqual([]);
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
