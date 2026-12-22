import { act } from '@testing-library/react';
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  fixtureFeedData,
  fixtureFeedPage,
  fixtureFeedPost,
  fixtureFeedOffice,
  postItem,
} from '@/lib/optimistic-feed.fixtures';
import { feedQueryKey } from '@/lib/optimistic-feed';
import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { useDeleteFeedPost, useRemoveFeedTag } from './use-feed-post-actions';
import { location } from '@/platform/location';
import { queryClientFake } from '@/test/platform/query-client';
import { useFeedLocation } from './use-feed-location';
import { useFeedRun } from './use-feed-run';

// The nudges feature's index, which the data layer asks for its nudges through, also exports its
// slots. react-native-safe-area-context and react-native-svg name their CommonJS builds as `main`,
// which load the phone files; the module builds are the ones that run on the web.
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));
let stub: ApiStub;
beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('removes every instance of a deleted post after acceptance', async () => {
  const post = fixtureFeedPost(2);
  const hook = renderHookWithClient(() => useDeleteFeedPost());
  const feed = fixtureFeedData([
    fixtureFeedPage([postItem(0, post)], 'next'),
    fixtureFeedPage([postItem(1, post)]),
  ]);
  hook.client.setQueryData(feedQueryKey(), feed);
  stub.use([
    { method: 'DELETE', path: '/v1/posts/' + post.id, reply: { kind: 'empty', status: 204 } },
  ]);
  await act(async () => {
    expect(await hook.result.current.send(post.id, 'post:' + post.id)).toEqual({ ok: true });
  });
  expect(hook.client.getQueryData(feedQueryKey())).toMatchObject({
    pages: [{ items: [] }, { items: [] }],
  });
});
it('keeps tags after a refusal', async () => {
  const post = fixtureFeedPost(2);
  const hook = renderHookWithClient(() => useRemoveFeedTag());
  const feed = fixtureFeedData([fixtureFeedPage([postItem(0, post)])]);
  hook.client.setQueryData(feedQueryKey(), feed);
  stub.use([
    {
      method: 'DELETE',
      path: '/v1/posts/' + post.id + '/tags/me',
      reply: apiError(404, 'not_found'),
    },
  ]);
  await act(async () => {
    expect(await hook.result.current.send(post.id, 'viewer')).toEqual({
      ok: false,
      code: 'not_found',
    });
  });
  expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
});
it('keeps the run refusal code and does not mutate the feed', async () => {
  const office = fixtureFeedOffice(2);
  const hook = renderHookWithClient(() => useFeedRun());
  const feed = fixtureFeedData([fixtureFeedPage([])]);
  hook.client.setQueryData(feedQueryKey(), feed);
  stub.use([
    {
      method: 'POST',
      path: '/v1/offices/' + office.id + '/run',
      reply: apiError(422, 'office_not_runnable'),
    },
  ]);
  await act(async () => {
    expect(await hook.result.current.run(office)).toEqual({
      ok: false,
      code: 'office_not_runnable',
    });
  });
  expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
});

it('never sends or retains a position acquired after the connection drops', async () => {
  const hook = renderHookWithClient(() => useFeedLocation());
  vi.spyOn(location, 'getCurrentPosition').mockImplementation(() => {
    queryClientFake.setOnline(false);
    return Promise.resolve({ kind: 'position', lat: 0, lng: 0, precision: 'exact' });
  });
  await act(async () => {
    expect(await hook.result.current.run(vi.fn())).toEqual({ kind: 'failure', failure: 'failed' });
    queryClientFake.setOnline(true);
  });
  expect(hook.client.getMutationCache().getAll()).toHaveLength(0);
  expect(stub.requests).toHaveLength(0);
});

it('never queues offline account changes for reconnection', async () => {
  const hook = renderHookWithClient(() => ({
    deletePost: useDeleteFeedPost(),
    remove: useRemoveFeedTag(),
    run: useFeedRun(),
  }));
  const post = fixtureFeedPost(2);
  await act(async () => {
    queryClientFake.setOnline(false);
    expect((await hook.result.current.deletePost.send(post.id, null)).ok).toBe(false);
    expect((await hook.result.current.remove.send(post.id, 'viewer')).ok).toBe(false);
    expect((await hook.result.current.run.run(fixtureFeedOffice(2))).ok).toBe(false);
    queryClientFake.setOnline(true);
  });
  expect(stub.requests).toHaveLength(0);
  expect(hook.client.getMutationCache().getAll()).toHaveLength(0);
});

it('keeps a post visible after a refused delete', async () => {
  const post = fixtureFeedPost(2);
  const hook = renderHookWithClient(() => useDeleteFeedPost());
  const feed = fixtureFeedData([fixtureFeedPage([postItem(0, post)])]);
  hook.client.setQueryData(feedQueryKey(), feed);
  stub.use([{ method: 'DELETE', path: '/v1/posts/' + post.id, reply: apiError(403, 'forbidden') }]);
  await act(async () => {
    expect(await hook.result.current.send(post.id, 'post:' + post.id)).toEqual({
      ok: false,
      code: 'forbidden',
    });
  });
  expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
});
