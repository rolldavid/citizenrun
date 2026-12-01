import type { DeclarationView, Me, OfficeSummary, Page } from '@citizenrun/shared';
import {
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
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setScreenFocused } from '@/test/router-mock';

import { BOOKMARKS_PAGE_SIZE } from '../data/my-bookmarks';
import { RUNNING_PAGE_SIZE } from '../data/my-declarations';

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

let stub: ApiStub;

function answer(
  declarations: StubReply | ((request: RecordedRequest) => StubReply),
  bookmarks: StubReply | ((request: RecordedRequest) => StubReply),
): void {
  stub.use([
    { method: 'GET', path: DECLARATIONS, reply: declarations },
    { method: 'GET', path: BOOKMARKS, reply: bookmarks },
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
    expect(data.tabs).toEqual(['running', 'bookmarks']);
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

  it('running first even with no declarations', async () => {
    answer(json(200, { items: [], nextCursor: null }), json(200, BOOKMARK_PAGE));
    const hook = await mount();
    const data = dataOf(hook.result.current);
    expect(data.tab).toBe('running');
    expect(data.running.status).toBe('end');
    expect(data.running.items).toEqual([]);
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
    expect(dataOf(hook.result.current).tab).toBe('bookmarks');

    act(() => {
      dataOf(hook.result.current).onTabChange('posts');
    });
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
