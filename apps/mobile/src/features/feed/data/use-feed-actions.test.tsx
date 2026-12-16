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
import { useFeedRun } from './use-feed-run';
let stub: ApiStub;
beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});
afterEach(() => {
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
