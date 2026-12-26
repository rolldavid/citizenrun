import type {
  DeclarationView,
  FollowListItem,
  Me,
  OfficeSummary,
  Page,
  PostView,
  UserProfile,
} from '@citizenrun/shared';
import {
  getGetUserQueryKey,
  getListMyBookmarksInfiniteQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRootViewModel, writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import {
  fixturePost,
  fixtureUser,
  fixtureUserProfile,
} from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerModule, setScreenFocused } from '@/test/router-mock';

import { BOOKMARKS_PAGE_SIZE } from '../data/my-bookmarks';
import { RUNNING_PAGE_SIZE } from '../data/my-declarations';
import { USER_POSTS_PAGE_SIZE } from '../data/user-queries';

import type { OwnProfileViewModel } from './own-profile.types';
import { useOwnProfileViewModel } from './use-own-profile-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens: the web builds of these two libraries, as its
// own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const DECLARATIONS = '/v1/me/declarations';
const BOOKMARKS = '/v1/me/bookmarks';
const PROFILE = '/v1/users/test_fixture';
const POSTS = '/v1/users/test_fixture/posts';
const FOLLOWING = '/v1/users/test_fixture/following';

const OFFICE: OfficeSummary = fixtureOfficeSummary({ slug: 'fixture-county-treasurer' });
const SAVED: OfficeSummary = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000002201',
  slug: 'fixture-library-trustee',
  title: 'Fixture Library Trustee',
  viewer: { following: false, bookmarked: true, running: false, declarationId: null },
});
const DECLARATION: DeclarationView = fixtureDeclarationDetail(OFFICE).declaration;
const SECOND: DeclarationView = fixtureDeclarationDetail(
  { ...OFFICE, id: '01890000-0000-7000-8000-000000002202', slug: 'fixture-school-board' },
  '01890000-0000-7000-8000-000000002203',
).declaration;

const RUNNING_PAGE: Page<DeclarationView> = { items: [DECLARATION], nextCursor: null };
const BOOKMARK_PAGE: Page<OfficeSummary> = { items: [SAVED], nextCursor: null };
const NO_RUNNING: Page<DeclarationView> = { items: [], nextCursor: null };

// The viewer's own public profile: the counts the header shows.
const OWN: UserProfile = fixtureUserProfile({
  id: fixtureMe().id,
  handle: 'test_fixture',
  name: 'Fixture Person',
  counts: { posts: 1, followers: 5, following: 3 },
  isSelf: true,
});
const OWN_POST: PostView = fixturePost({
  id: '01890000-0000-7000-8000-000000009301',
  author: fixtureUser({ id: OWN.id, handle: 'test_fixture', name: 'Fixture Person' }),
});
const POSTS_PAGE: Page<PostView> = { items: [OWN_POST], nextCursor: null };

let stub: ApiStub;

function answer(
  declarations: StubReply | ((request: RecordedRequest) => StubReply),
  bookmarks: StubReply | ((request: RecordedRequest) => StubReply),
): void {
  stub.use([
    { method: 'GET', path: DECLARATIONS, reply: declarations },
    { method: 'GET', path: BOOKMARKS, reply: bookmarks },
    { method: 'GET', path: PROFILE, reply: json(200, OWN) },
    { method: 'GET', path: POSTS, reply: json(200, POSTS_PAGE) },
  ]);
}

function requestsTo(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

function dataOf(vm: OwnProfileViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

/** Lets the answers and the effects that follow them arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mount(me: Me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient(() => useOwnProfileViewModel());
  await settle();
  return hook;
}

async function focus(focused: boolean): Promise<void> {
  act(() => {
    setScreenFocused(focused);
  });
  await settle();
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetPushRegistration();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  queryClientFake.setOnline(true);
});

describe('useOwnProfileViewModel', () => {
  it('asks for open declarations and bookmarks', async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    await mount();
    expect(requestsTo(DECLARATIONS).map((request) => request.query)).toEqual([
      { status: 'open', limit: String(RUNNING_PAGE_SIZE) },
    ]);
    expect(requestsTo(BOOKMARKS).map((request) => request.query)).toEqual([
      { limit: String(BOOKMARKS_PAGE_SIZE) },
    ]);
    expect(RUNNING_PAGE_SIZE).toBe(20);
    expect(BOOKMARKS_PAGE_SIZE).toBe(20);
  });

  it('ready with running first', async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const data = dataOf(hook.result.current);
    expect(data.me.handle).toBe('test_fixture');
    expect(data.tab).toBe('running');
    expect(data.tabs).toEqual(['posts', 'running', 'bookmarks']);
    expect(data.profile).toEqual(OWN);
    expect(data.posts).toBeNull();
    expect(data.createHref).toBe('/create');
    expect(data.editHref).toBe('/settings/profile');
    expect(data.settingsHref).toBe('/settings');
    expect(data.exploreHref).toBe('/explore');
    expect(data.running.status).toBe('end');
    expect(data.running.items).toEqual([
      { declaration: DECLARATION, href: '/office/fixture-county-treasurer/run' },
    ]);
    expect(data.bookmarks.status).toBe('end');
    expect(data.bookmarks.items).toHaveLength(1);
    expect(data.bookmarks.items[0]).toMatchObject({
      office: SAVED,
      href: '/office/fixture-library-trustee',
      itemKey: `office:${SAVED.id}`,
      actions: { runState: 'idle', bookmarked: true, following: false },
    });
  });

  it('the posts tab is the default without a declaration', async () => {
    answer(json(200, NO_RUNNING), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    const data = dataOf(hook.result.current);
    expect(data.tab).toBe('posts');
    expect(data.running.status).toBe('end');
    expect(data.running.items).toEqual([]);
    expect(requestsTo(POSTS).map((request) => request.query)).toEqual([
      { limit: String(USER_POSTS_PAGE_SIZE) },
    ]);
    expect(data.posts).toMatchObject({
      items: [{ post: OWN_POST, href: `/p/${OWN_POST.id}` }],
      status: 'end',
    });
  });

  it('Running stays the default with one', async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    const data = dataOf(hook.result.current);
    expect(data.tab).toBe('running');
    expect(data.posts).toBeNull();
    // The grid is not read while its tab is closed.
    expect(requestsTo(POSTS)).toEqual([]);

    act(() => {
      dataOf(hook.result.current).onTabChange('posts');
    });
    await settle();
    expect(dataOf(hook.result.current).tab).toBe('posts');
    expect(requestsTo(POSTS)).toHaveLength(1);
    expect(dataOf(hook.result.current).posts?.items).toHaveLength(1);
  });

  it('counts come from the public profile', async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    expect(requestsTo(PROFILE)).toHaveLength(1);
    expect(dataOf(hook.result.current).profile?.counts).toEqual({
      posts: 1,
      followers: 5,
      following: 3,
    });
  });

  it('keeps Settings and private tabs available while a suspended viewer is hidden', async () => {
    stub.use([
      { method: 'GET', path: DECLARATIONS, reply: json(200, NO_RUNNING) },
      { method: 'GET', path: BOOKMARKS, reply: json(200, BOOKMARK_PAGE) },
      { method: 'GET', path: PROFILE, reply: apiError(404, 'not_found') },
      { method: 'GET', path: POSTS, reply: apiError(404, 'not_found') },
    ]);
    const hook = await mount(
      fixtureMe({
        status: 'suspended',
        suspension: { reason: 'spam', since: '2027-01-09T12:00:00Z' },
      }),
    );
    expect(hook.result.current).toMatchObject({
      status: 'ready',
      data: {
        settingsHref: '/settings',
        profile: null,
        tabs: ['running', 'bookmarks'],
        tab: 'running',
        posts: null,
      },
    });
    act(() => {
      dataOf(hook.result.current).onTabChange('bookmarks');
    });
    expect(dataOf(hook.result.current).bookmarks.items[0]?.office).toEqual(SAVED);
    await focus(false);
    await focus(true);
    expect(dataOf(hook.result.current).tab).toBe('bookmarks');
    expect(stub.requests.filter(({ path }) => path.startsWith('/v1/users/'))).toEqual([]);
  });

  it('hides cached posts and counts when suspension starts on the Posts tab', async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    act(() => {
      dataOf(hook.result.current).onTabChange('posts');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).posts?.items).toHaveLength(1);
    });
    act(() => {
      writeMeToCache(
        queryClient.get(),
        fixtureMe({
          status: 'suspended',
          suspension: { reason: 'spam', since: '2027-01-09T12:00:00Z' },
        }),
      );
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current)).toMatchObject({
        tab: 'running',
        profile: null,
        posts: null,
        settingsHref: '/settings',
      });
    });
  });

  it('waits for the public profile', async () => {
    stub.use([
      { method: 'GET', path: DECLARATIONS, reply: json(200, RUNNING_PAGE) },
      { method: 'GET', path: BOOKMARKS, reply: json(200, BOOKMARK_PAGE) },
      { method: 'GET', path: PROFILE, reply: { kind: 'hang' } },
    ]);
    const hook = await mount();
    expect(hook.result.current.status).toBe('loading');
  });

  it("the owner's following list includes offices", async () => {
    const followed: FollowListItem[] = [
      { targetType: 'office', followedAt: '2027-01-10T12:00:00.000Z', office: SAVED },
      { targetType: 'user', followedAt: '2027-01-09T12:00:00.000Z', user: fixtureUser() },
    ];
    stub.use([
      { method: 'GET', path: DECLARATIONS, reply: json(200, RUNNING_PAGE) },
      { method: 'GET', path: BOOKMARKS, reply: json(200, BOOKMARK_PAGE) },
      { method: 'GET', path: PROFILE, reply: json(200, OWN) },
      { method: 'GET', path: FOLLOWING, reply: json(200, { items: followed, nextCursor: null }) },
    ]);
    const hook = await mount();
    expect(requestsTo(FOLLOWING)).toEqual([]);
    act(() => {
      dataOf(hook.result.current).onOpenFollowing();
    });
    await settle();
    expect(requestsTo(FOLLOWING).map((request) => request.query)).toEqual([{ limit: '50' }]);
    const list = dataOf(hook.result.current).followList;
    expect(list?.which).toBe('following');
    // The owner is never capped.
    expect(list?.capped).toBe(false);
    expect(list?.list.items.map((row) => row.kind)).toEqual(['office', 'user']);
    expect(list?.list.items[0]).toMatchObject({
      kind: 'office',
      entry: { office: SAVED, href: '/office/fixture-library-trustee' },
    });
  });

  it('the address that asks for the following list opens it once', async () => {
    stub.use([
      { method: 'GET', path: DECLARATIONS, reply: json(200, RUNNING_PAGE) },
      { method: 'GET', path: BOOKMARKS, reply: json(200, BOOKMARK_PAGE) },
      { method: 'GET', path: PROFILE, reply: json(200, OWN) },
      { method: 'GET', path: FOLLOWING, reply: json(200, { items: [], nextCursor: null }) },
    ]);
    routerModule.router.setParams({ list: 'following' });
    writeMeToCache(queryClient.get(), fixtureMe());
    const hook = renderHookWithClient(() =>
      useOwnProfileViewModel({
        openFollowing: routerModule.useLocalSearchParams()['list'] === 'following',
      }),
    );
    await settle();
    expect(dataOf(hook.result.current).followList?.which).toBe('following');
    act(() => {
      dataOf(hook.result.current).followList?.onClose();
    });
    await settle();
    expect(dataOf(hook.result.current).followList).toBeNull();
    // Asked for again, it opens again.
    act(() => {
      routerModule.router.setParams({ list: 'following' });
    });
    await settle();
    expect(dataOf(hook.result.current).followList?.which).toBe('following');
  });

  it("the person's choice holds", async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    act(() => {
      dataOf(hook.result.current).onTabChange('bookmarks');
    });
    expect(dataOf(hook.result.current).tab).toBe('bookmarks');

    act(() => {
      dataOf(hook.result.current).onRefresh();
    });
    await settle();
    expect(requestsTo(DECLARATIONS)).toHaveLength(2);
    expect(requestsTo(BOOKMARKS)).toHaveLength(2);
    expect(requestsTo(PROFILE)).toHaveLength(2);
    // The grid's tab is closed, so a refresh does not ask for it.
    expect(requestsTo(POSTS)).toEqual([]);
    expect(dataOf(hook.result.current).tab).toBe('bookmarks');
  });

  it('refetches both lists when the tab regains focus', async () => {
    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    await mount();
    expect(requestsTo(DECLARATIONS)).toHaveLength(1);
    expect(requestsTo(BOOKMARKS)).toHaveLength(1);
    await focus(false);
    expect(requestsTo(DECLARATIONS)).toHaveLength(1);
    await focus(true);
    expect(requestsTo(DECLARATIONS)).toHaveLength(2);
    expect(requestsTo(BOOKMARKS)).toHaveLength(2);
  });

  it('a failed bookmarks page stays inside its tab', async () => {
    answer(json(200, RUNNING_PAGE), apiError(500, 'internal'));
    const hook = await mount();
    expect(hook.result.current.status).toBe('ready');
    expect(dataOf(hook.result.current).bookmarks).toMatchObject({
      items: [],
      status: 'moreFailed',
    });

    answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
    act(() => {
      dataOf(hook.result.current).bookmarks.onRetryMore();
    });
    await settle();
    expect(requestsTo(BOOKMARKS)).toHaveLength(2);
    expect(dataOf(hook.result.current).bookmarks).toMatchObject({ status: 'end' });
    expect(dataOf(hook.result.current).bookmarks.items).toHaveLength(1);
  });

  it('pages', async () => {
    answer(
      (request) => {
        if (request.query.cursor === undefined) {
          return json(200, { items: [DECLARATION], nextCursor: 'c1' });
        }
        if (request.query.cursor === 'c1') return json(200, { items: [SECOND], nextCursor: null });
        return apiError(400, 'invalid_cursor');
      },
      json(200, BOOKMARK_PAGE),
    );
    const hook = await mount();
    expect(dataOf(hook.result.current).running.status).toBe('ready');

    act(() => {
      dataOf(hook.result.current).running.onEndReached();
    });
    await settle();
    expect(requestsTo(DECLARATIONS).map((request) => request.query)).toEqual([
      { status: 'open', limit: '20' },
      { status: 'open', limit: '20', cursor: 'c1' },
    ]);
    const running = dataOf(hook.result.current).running;
    expect(running.status).toBe('end');
    expect(running.items.map((entry) => entry.href)).toEqual([
      '/office/fixture-county-treasurer/run',
      '/office/fixture-school-board/run',
    ]);

    act(() => {
      dataOf(hook.result.current).running.onEndReached();
    });
    await settle();
    expect(requestsTo(DECLARATIONS)).toHaveLength(2);
  });

  describe('generic states', () => {
    it('no cache offline is offline', async () => {
      queryClientFake.setOnline(false);
      answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
      const hook = await mount();
      expect(hook.result.current.status).toBe('offline');
      expect(requestsTo(DECLARATIONS)).toEqual([]);
    });

    it('cached offline is ready and stale', async () => {
      const client = queryClient.get();
      client.setQueryData(
        getListMyDeclarationsInfiniteQueryKey({ status: 'open', limit: RUNNING_PAGE_SIZE }),
        { pages: [RUNNING_PAGE], pageParams: [undefined] },
      );
      client.setQueryData(getListMyBookmarksInfiniteQueryKey({ limit: BOOKMARKS_PAGE_SIZE }), {
        pages: [BOOKMARK_PAGE],
        pageParams: [undefined],
      });
      client.setQueryData(getGetUserQueryKey('test_fixture'), OWN);
      queryClientFake.setOnline(false);
      answer(json(200, RUNNING_PAGE), json(200, BOOKMARK_PAGE));
      const hook = await mount();
      expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });
      expect(dataOf(hook.result.current).running.items).toHaveLength(1);
      expect(dataOf(hook.result.current).bookmarks.items).toHaveLength(1);
    });

    // Last: the root view-model starts the app for the rest of this file.
    it('a failed Me is an error', async () => {
      // A stored session, so the root view-model starts and Me is asked
      sessionFake.scriptPresence('present');
      stub.use([
        { method: 'GET', path: '/v1/me', reply: apiError(500, 'internal') },
        { method: 'GET', path: DECLARATIONS, reply: json(200, RUNNING_PAGE) },
        { method: 'GET', path: BOOKMARKS, reply: json(200, BOOKMARK_PAGE) },
      ]);
      const hook = renderHookWithClient(() => {
        useRootViewModel();
        return useOwnProfileViewModel();
      });
      await waitFor(() => {
        expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
      });
    });
  });
});
