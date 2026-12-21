import type { FeedPage } from '@citizenrun/shared';
import { getGetUnreadMessageCountsQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { feedQueryKey } from '@/lib/optimistic-feed';
import {
  deadlineItem,
  fixtureFeedData,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPost,
  postItem,
  repostItem,
  fixtureFeedUser,
} from '@/lib/optimistic-feed.fixtures';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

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

const POST = fixtureFeedPost(2, { author: fixtureFeedUser(5) });
const OFFICE = fixtureFeedOffice(3);
const PAGE = fixtureFeedPage([postItem(0, POST), deadlineItem(1, OFFICE)]);
const REPOST_PATH = `/v1/posts/${POST.id}/repost`;
const SHARE_PATH = `/v1/offices/${OFFICE.id}/share`;

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), fixtureMe());
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

function ready(vm: HomeViewModel) {
  if (vm.status !== 'ready') throw new Error(vm.status);
  return vm.data;
}

function mount(initial: FeedPage = PAGE) {
  queryClient.get().setQueryData(feedQueryKey(), fixtureFeedData([initial]));
  const hook = renderHookWithClient(() => useHomeViewModel());
  return { ...hook, data: () => ready(hook.result.current) };
}

function repostEvents() {
  return tracker.record.mock.calls.filter(
    (call: unknown[]) => (call[0] as { event: string }).event === 'repost',
  );
}

describe('Home reposts and messages', () => {
  it("unreadMessages comes from E-MSG-12's messages count", async () => {
    queryClient
      .get()
      .setQueryData(getGetUnreadMessageCountsQueryKey(), { messages: 3, requests: 5 });
    const hook = mount();
    await waitFor(() => {
      expect(hook.data().unreadMessages).toBe(3);
    });
    expect(hook.data().messagesHref).toBe('/messages');
  });

  it("a repost confirmed from a feed item reports one repost event with the item's origin", async () => {
    stub.use([{ method: 'POST', path: REPOST_PATH, reply: json(201, POST) }]);
    const hook = mount();
    const row = hook.data().items[0];
    if (row?.kind !== 'post') throw new Error('missing post');
    act(() => {
      row.post.onToggleRepost?.();
    });
    expect(hook.data().repostFlow.target).toEqual({ kind: 'post', postId: POST.id });
    act(() => {
      hook.data().repostFlow.onConfirm('  ');
    });
    await waitFor(() => {
      expect(hook.data().repostFlow.target).toBeNull();
    });
    const sent = stub.requests.filter((request) => request.path === REPOST_PATH);
    expect(sent).toEqual([expect.objectContaining({ method: 'POST', body: { note: null } })]);
    expect(repostEvents()).toEqual([
      [
        {
          snapshotId: row.item.snapshotId,
          position: row.item.position,
          itemKey: row.item.key,
          event: 'repost',
          value: null,
        },
      ],
    ]);
    // The feed shows the repost at once.
    const after = hook.data().items[0];
    expect(after?.kind === 'post' && after.post.post.viewer.reposted).toBe(true);
  });

  it("an office share from an office card reports repost with the card's key", async () => {
    stub.use([
      {
        method: 'POST',
        path: SHARE_PATH,
        reply: json(201, fixtureFeedPost(9, { kind: 'office_share', sharedOffice: OFFICE })),
      },
    ]);
    const hook = mount();
    const row = hook.data().items.find((each) => each.kind === 'office');
    if (row?.kind !== 'office') throw new Error('missing office');
    act(() => {
      row.menu.onShare?.();
    });
    await waitFor(() => {
      expect(hook.data().shareMenu.open).toBe(true);
    });
    expect(hook.data().shareMenu.extraItems.map((each) => each.id)).toEqual([
      'shareToFollowers',
      'sendInMessage',
    ]);
    act(() => {
      hook.data().shareMenu.extraItems[0]?.onSelect();
    });
    expect(hook.data().shareMenu.open).toBe(false);
    expect(hook.data().repostFlow.target).toEqual({ kind: 'office', officeId: OFFICE.id });
    act(() => {
      hook.data().repostFlow.onConfirm('Run for this');
    });
    await waitFor(() => {
      expect(hook.data().repostFlow.notice).toEqual({ seq: 1, kind: 'officeShared' });
    });
    expect(stub.requests.filter((request) => request.path === SHARE_PATH)).toEqual([
      expect.objectContaining({ method: 'POST', body: { note: 'Run for this' } }),
    ]);
    expect(repostEvents()).toEqual([
      [
        {
          snapshotId: row.item.snapshotId,
          position: row.item.position,
          itemKey: row.item.key,
          event: 'repost',
          value: null,
        },
      ],
    ]);
  });

  it('an undo reports nothing', async () => {
    const reposted = { ...POST, viewer: { ...POST.viewer, reposted: true } };
    stub.use([
      {
        method: 'DELETE',
        path: REPOST_PATH,
        reply: json(200, { reposted: false, repostCount: 0 }),
      },
    ]);
    const hook = mount(fixtureFeedPage([repostItem(0, reposted, [fixtureFeedUser(6)])]));
    const row = hook.data().items[0];
    if (row?.kind !== 'post') throw new Error('missing post');
    act(() => {
      row.post.onToggleRepost?.();
    });
    expect(hook.data().repostFlow.target).toBeNull();
    await waitFor(() => {
      expect(stub.requests.filter((request) => request.path === REPOST_PATH)).toHaveLength(1);
    });
    expect(stub.requests.find((request) => request.path === REPOST_PATH)?.method).toBe('DELETE');
    expect(repostEvents()).toEqual([]);
  });

  it("the viewer's own post has no repost toggle", () => {
    const own = { ...POST, viewer: { ...POST.viewer, isAuthor: true } };
    const hook = mount(fixtureFeedPage([postItem(0, own)]));
    const row = hook.data().items[0];
    if (row?.kind !== 'post') throw new Error('missing post');
    expect(row.post.onToggleRepost).toBeNull();
  });
});
