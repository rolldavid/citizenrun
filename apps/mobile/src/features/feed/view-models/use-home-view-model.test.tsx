import type { FeedPage } from '@citizenrun/shared';
import { getGetPostQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { postUpload } from '@/features/post';
import { writeMeToCache } from '@/features/system';
import { markNavigationReady, peekFeedOrigin, resetNavigationState } from '@/lib/navigation';
import { feedQueryKey } from '@/lib/optimistic-feed';
import {
  deadlineItem,
  fixtureFeedOffice,
  fixtureFeedData,
  fixtureFeedPage,
  fixtureFeedPost,
  postItem,
  setLocationItem,
} from '@/lib/optimistic-feed.fixtures';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { locationFake } from '@/test/platform/location';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import type { HomeViewModel } from './home.types';
import { useHomeViewModel } from './use-home-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

const tracker = vi.hoisted(() => ({ record: vi.fn(), visibleChanged: vi.fn() }));
vi.mock('../data/feed-events', () => ({ useFeedEventTracker: () => tracker }));
const post = fixtureFeedPost(2);
const page = fixtureFeedPage([
  postItem(0, post),
  deadlineItem(1, fixtureFeedOffice(3)),
  setLocationItem(2),
]);
let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), fixtureMe());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});
function ready(vm: HomeViewModel) {
  if (vm.status !== 'ready') throw new Error(vm.status);
  return vm.data;
}
function mount(initial: FeedPage = page) {
  queryClient.get().setQueryData(feedQueryKey(), fixtureFeedData([initial]));
  const hook = renderHookWithClient(() => useHomeViewModel());
  return { ...hook, data: () => ready(hook.result.current) };
}
const reads = () => stub.requests.filter((r) => r.path === '/v1/feed');

it('ignores a successful run from a previous session', async () => {
  const hook = mount();
  const row = hook.data().items.find((item) => item.kind === 'office');
  if (!row) throw new Error('missing office');
  const path = `/v1/offices/${row.office.office.id}/run`;
  stub.use([{ method: 'POST', path, reply: json(200, {}) }]);
  const send = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const response = await send(...args);
    await gate;
    return response;
  });
  act(row.office.actions.onRun);
  await waitFor(() => {
    expect(stub.requests.some((request) => request.path === path)).toBe(true);
  });
  const mutation = hook.client.getMutationCache().getAll().at(-1);
  hook.unmount();
  hook.client.clear();
  const replacement = fixtureFeedData([page]);
  hook.client.setQueryData(feedQueryKey(), replacement);
  release();
  await waitFor(() => {
    expect(mutation?.state.status).toBe('success');
  });
  expect(hook.client.getQueryData(feedQueryKey())).toBe(replacement);
  expect(routerCalls).toEqual([]);
});

it('keeps an empty snapshot identity and requests an ordinary first page on reload', async () => {
  const empty = fixtureFeedPage([]);
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  const hook = mount(empty);
  expect(hook.data().snapshotId).toBe(empty.snapshotId);
  expect(hook.data().items).toEqual([]);
  expect(reads()).toHaveLength(0);
  act(() => {
    hook.data().onLoadNewer();
  });
  await waitFor(() => {
    expect(hook.data().items).toHaveLength(3);
  });
  expect(reads().map((r) => r.query)).toEqual([{}]);
});

it('sends no feed request on focus or reconnect and retries the first uncached page normally', async () => {
  stub.use([{ method: 'GET', path: '/v1/feed', reply: apiError(500, 'internal') }]);
  const hook = renderHookWithClient(() => useHomeViewModel());
  await waitFor(() => {
    expect(hook.result.current.status).toBe('error');
  });
  const vm = hook.result.current;
  if (vm.status !== 'error') throw new Error('missing retry');
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  act(vm.onRetry);
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  act(() => {
    queryClientFake.setOnline(false);
    queryClientFake.setFocused(false);
  });
  expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });
  act(() => {
    queryClientFake.setOnline(true);
    queryClientFake.setFocused(true);
  });
  expect(reads().map((r) => r.query)).toEqual([{}, {}]);
});

it('attributes a profile follow and a comments visit to their actual routes with one open each', () => {
  const hook = mount();
  const row = hook.data().items[0];
  if (row?.kind !== 'post') throw new Error('missing post');
  const origin = { itemKey: row.item.key, snapshotId: page.snapshotId, position: 0 };
  hook.data().onOpenItem(row.item.id, null, row.post.authorHref);
  expect(peekFeedOrigin(row.post.authorHref, Date.now())).toEqual(origin);
  expect(peekFeedOrigin(row.post.href, Date.now())).toBeNull();
  expect(tracker.record).toHaveBeenCalledExactlyOnceWith({ ...origin, event: 'open', value: null });
  hook.data().onOpenItem(row.item.id, null);
  expect(peekFeedOrigin(row.post.href, Date.now())).toEqual(origin);
  expect(tracker.record).toHaveBeenCalledTimes(2);
  hook.data().onVisibleChange([row.item.id, 'unknown']);
  expect(tracker.visibleChanged).toHaveBeenCalledWith([{ id: row.item.id, ...origin }]);
});

it.each(['post', 'office'] as const)(
  'retains the %s share origin while the action menu closes',
  async (kind) => {
    const hook = mount();
    const row = hook.data().items.find((r) => r.kind === kind);
    if (row?.kind !== 'post' && row?.kind !== 'office') throw new Error('no row');
    if (row.kind === 'office')
      act(() => {
        hook.data().onOpenMenu(row.item.id);
      });
    act(() => {
      if (row.kind === 'office') row.menu.onShare?.();
      else row.post.onShare();
    });
    expect(hook.data().openMenuItemId).toBeNull();
    expect(hook.data().shareItemId).toBe(row.item.id);
    await waitFor(() => {
      expect(hook.data().shareMenu.open).toBe(true);
    });
  },
);

it('lets a viewer cancel after going offline and never replays delete, hide or location', async () => {
  const mine = { ...post, viewer: { ...post.viewer, isAuthor: true } };
  const hook = mount(fixtureFeedPage([postItem(0, mine), setLocationItem(1)]));
  const [row, prompt] = hook.data().items;
  if (row?.kind !== 'post' || prompt?.kind !== 'prompt') throw new Error('missing rows');
  act(() => row.post.menu.onDelete?.());
  const confirm = hook.data().onConfirmDelete;
  act(() => {
    queryClientFake.setOnline(false);
  });
  act(() => {
    confirm();
    row.post.menu.onHide?.();
    prompt.onUseDevice();
  });
  expect(hook.data().deletePost?.status).toBe('idle');
  act(hook.data().onCancelDelete);
  expect(hook.data().deletePost).toBeNull();
  act(() => {
    queryClientFake.setOnline(true);
  });
  await waitFor(() => {
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: false });
  });
  expect(locationFake.calls).toHaveLength(0);
  expect(hook.client.getMutationCache().getAll()).toHaveLength(0);
  expect(stub.requests.filter((r) => r.method !== 'GET')).toEqual([]);
});

it.each(['live', 'held', 'failed'] as const)(
  'pull refreshes the feed and a processing post that became %s',
  async (status) => {
    const pending = fixtureFeedPost(88, { status: 'processing' });
    const ids = [pending.id];
    vi.spyOn(postUpload, 'recentPostIds').mockReturnValue(ids);
    queryClient
      .get()
      .setQueryData(getGetPostQueryKey(pending.id), pending, { updatedAt: Date.now() + 1000 });
    const path = '/v1/posts/' + pending.id;
    stub.use([
      { method: 'GET', path, reply: json(200, { ...pending, status }) },
      { method: 'GET', path: '/v1/feed', reply: json(200, page) },
    ]);
    const hook = mount();
    expect(hook.data().ownNewPost?.post.status).toBe('processing');
    act(hook.data().onRefresh);
    await waitFor(() => {
      expect(hook.data().ownNewPost?.post.status).toBe(status);
    });
    expect(stub.requests.filter((r) => r.path === path)).toHaveLength(1);
    expect(reads().map((r) => r.query)).toEqual([{ refresh: '1' }]);
  },
);

it('refreshes the snapshot after saving location without refetching own post sources', async () => {
  const pending = fixtureFeedPost(88, { status: 'processing' });
  vi.spyOn(postUpload, 'recentPostIds').mockReturnValue([pending.id]);
  queryClient
    .get()
    .setQueryData(getGetPostQueryKey(pending.id), pending, { updatedAt: Date.now() + 1000 });
  stub.use([
    {
      method: 'PUT',
      path: '/v1/me/location',
      reply: json(200, {
        outcome: 'matched',
        territory: null,
        me: fixtureMe(),
        districts: [],
        officeCount: 0,
        exactDistrictCount: 0,
      }),
    },
    { method: 'GET', path: '/v1/feed', reply: json(200, page) },
  ]);
  const hook = mount();
  const prompt = hook.data().items.find((r) => r.kind === 'prompt');
  if (!prompt) throw new Error('missing prompt');
  act(prompt.onUseDevice);
  await waitFor(() => {
    expect(reads()).toHaveLength(1);
  });
  expect(reads().map((r) => r.query)).toEqual([{ refresh: '1' }]);
  expect(stub.requests.filter((r) => r.path === '/v1/posts/' + pending.id)).toHaveLength(0);
});
