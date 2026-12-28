import type { Me } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import {
  markNavigationReady,
  rememberFeedOrigin,
  resetNavigationState,
  setFeedEventSink,
} from '@/lib/navigation';
import type { FeedOrigin, FeedOriginEvent } from '@/lib/navigation';
import { setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  FIXTURE_POST_ID,
  fixtureComment,
  fixturePost,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import type { PostData, PostViewModel } from './post.types';
import { usePostViewModel } from './use-post-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const POST_PATH = `/v1/posts/${FIXTURE_POST_ID}`;
const COMMENTS_PATH = `${POST_PATH}/comments`;
const LIKE_PATH = `${POST_PATH}/like`;
const BELL = fixtureUser({ id: FIXTURE_BELL_ID, handle: 'test_bell', name: 'Bell Fixture' });
const POST = fixturePost({ author: BELL });
const ORIGIN: FeedOrigin = {
  snapshotId: '01900000-0000-7000-8000-000000000a02',
  position: 7,
  itemKey: `post:${FIXTURE_POST_ID}`,
};
const ME: Partial<Me> = {
  id: FIXTURE_AMES_ID,
  handle: 'test_ames',
  newAccountUntil: '2020-01-01T00:00:00.000Z',
};

const events: FeedOriginEvent[] = [];
let stub: ApiStub;
let unsink: () => void = () => undefined;

function dataOf(vm: PostViewModel): PostData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function loaded(options: { fromFeed: boolean; liked?: boolean; extra?: StubRoute[] }) {
  const post = { ...POST, viewer: { ...POST.viewer, liked: options.liked ?? false } };
  stub = installApiStub([
    { method: 'GET', path: POST_PATH, reply: json(200, post) },
    {
      method: 'GET',
      path: COMMENTS_PATH,
      reply: json(200, { items: [fixtureComment()], nextCursor: null }),
    },
    { method: 'POST', path: LIKE_PATH, reply: json(200, {}) },
    { method: 'DELETE', path: LIKE_PATH, reply: json(200, {}) },
    ...(options.extra ?? []),
  ]);
  configureTestApiClient();
  setSessionPresence('present');
  writeMeToCache(queryClient.get(), fixtureMe(ME));
  if (options.fromFeed) rememberFeedOrigin(ORIGIN, `/p/${FIXTURE_POST_ID}`);
  const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

beforeEach(() => {
  events.length = 0;
  markNavigationReady();
  setViewport(390, 844);
  unsink = setFeedEventSink((origin, event) => {
    expect(origin).toBe(ORIGIN);
    events.push(event);
  });
});

afterEach(() => {
  unsink();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  setViewport(1024, 768);
});

describe('the post page opened from a feed item', () => {
  it('reports nothing on arrival', async () => {
    await loaded({ fromFeed: true });
    expect(events).toEqual([]);
  });

  it('reports like on the press that likes, not on unlike', async () => {
    const hook = await loaded({ fromFeed: true });
    act(() => {
      dataOf(hook.result.current).entry.onToggleLike();
    });
    expect(events).toEqual(['like']);
    await waitFor(() => {
      expect(stub.requests.filter((request) => request.path === LIKE_PATH)).toHaveLength(1);
    });
    expect(stub.requests.find((request) => request.path === LIKE_PATH)?.method).toBe('POST');
  });

  it('an unlike reports nothing', async () => {
    const hook = await loaded({ fromFeed: true, liked: true });
    act(() => {
      dataOf(hook.result.current).entry.onToggleLike();
    });
    await waitFor(() => {
      expect(stub.requests.filter((request) => request.path === LIKE_PATH)).toHaveLength(1);
    });
    expect(stub.requests.find((request) => request.path === LIKE_PATH)?.method).toBe('DELETE');
    expect(events).toEqual([]);
  });

  it('reports comment after a send that succeeds', async () => {
    const hook = await loaded({
      fromFeed: true,
      extra: [{ method: 'POST', path: COMMENTS_PATH, reply: json(201, fixtureComment()) }],
    });
    act(() => {
      dataOf(hook.result.current).composer.onSend('A fixture comment.');
    });
    expect(events).toEqual([]);
    await waitFor(() => {
      expect(dataOf(hook.result.current).composer.sentCount).toBe(1);
    });
    expect(events).toEqual(['comment']);
  });

  it('does not attribute a delayed comment to a replacement tracker', async () => {
    const hook = await loaded({
      fromFeed: true,
      extra: [{ method: 'POST', path: COMMENTS_PATH, reply: json(201, fixtureComment()) }],
    });
    act(() => {
      dataOf(hook.result.current).composer.onSend('A fixture comment.');
      unsink();
      unsink = setFeedEventSink((_, event) => events.push(event));
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).composer.sentCount).toBe(1);
    });
    expect(events).toEqual([]);
  });

  it('reports nothing after a refused send', async () => {
    const hook = await loaded({
      fromFeed: true,
      extra: [{ method: 'POST', path: COMMENTS_PATH, reply: apiError(429, 'daily_limit_reached') }],
    });
    act(() => {
      dataOf(hook.result.current).composer.onSend('A fixture comment.');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).composer.errorCode).toBe('daily_limit_reached');
    });
    expect(events).toEqual([]);
  });

  it('shares with the origin', async () => {
    const hook = await loaded({ fromFeed: true });
    act(() => {
      dataOf(hook.result.current).entry.onShare?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).shareMenu.open).toBe(true);
    });
    await act(async () => {
      dataOf(hook.result.current).shareMenu.onSelect('shareLink');
      await Promise.resolve();
    });
    expect(events).toEqual(['share']);
  });

  it('a repost from a page opened from the feed reports repost with the origin', async () => {
    const repostPath = `${POST_PATH}/repost`;
    const hook = await loaded({
      fromFeed: true,
      extra: [{ method: 'POST', path: repostPath, reply: json(201, POST) }],
    });
    act(() => {
      dataOf(hook.result.current).entry.onToggleRepost?.();
    });
    expect(dataOf(hook.result.current).repost?.open).toBe(true);
    act(() => {
      dataOf(hook.result.current).repost?.onConfirm(null);
    });
    expect(events).toEqual([]);
    await waitFor(() => {
      expect(dataOf(hook.result.current).repostFlow.target).toBeNull();
    });
    expect(events).toEqual(['repost']);
    expect(stub.requests.filter((request) => request.path === repostPath)).toHaveLength(1);
  });

  it('reports nothing when the page was not opened from the feed', async () => {
    const hook = await loaded({
      fromFeed: false,
      extra: [{ method: 'POST', path: COMMENTS_PATH, reply: json(201, fixtureComment()) }],
    });
    act(() => {
      dataOf(hook.result.current).entry.onToggleLike();
    });
    act(() => {
      dataOf(hook.result.current).composer.onSend('A fixture comment.');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).composer.sentCount).toBe(1);
    });
    expect(events).toEqual([]);
  });
});
