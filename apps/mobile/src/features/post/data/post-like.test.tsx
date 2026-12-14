import type { Page, PostView } from '@citizenrun/shared';
import { getGetPostQueryKey, getListUserPostsInfiniteQueryKey } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { usePostLikeToggle } from './post-like';

const POST = fixturePost();
const LIKE_PATH = `/v1/posts/${POST.id}/like`;
const POST_KEY = getGetPostQueryKey(POST.id);
const PAGES_KEY = getListUserPostsInfiniteQueryKey(POST.author.handle);

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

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

/** Holds every request until the returned function is called. */
function holdRequests(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    await gate;
    return stubbed(input, init);
  });
  return release;
}

function cache(posts: readonly PostView[]): void {
  const client = queryClient.get();
  client.setQueryData(POST_KEY, POST);
  const pages: InfiniteData<Page<PostView>, string | undefined> = {
    pages: [{ items: [...posts], nextCursor: null }],
    pageParams: [undefined],
  };
  client.setQueryData(PAGES_KEY, pages);
}

/** The post as the post page and the author's grid hold it. */
function cached(): { liked: boolean; likes: number }[] {
  const client = queryClient.get();
  const page = client.getQueryData<InfiniteData<Page<PostView>>>(PAGES_KEY);
  const all = [client.getQueryData<PostView>(POST_KEY), ...(page?.pages[0]?.items ?? [])];
  return all.map((each) => {
    if (each === undefined) throw new Error('the post is not cached');
    return { liked: each.viewer.liked, likes: each.counts.likes };
  });
}

function likeRequests() {
  return stub.requests.filter((request) => request.path === LIKE_PATH);
}

describe('usePostLikeToggle', () => {
  it('likes at once and keeps it', async () => {
    stub.use([
      { method: 'POST', path: LIKE_PATH, reply: json(200, { liked: true, likeCount: 13 }) },
    ]);
    const release = holdRequests();
    cache([POST]);
    const hook = renderHookWithClient(() => usePostLikeToggle());

    act(() => {
      hook.result.current.toggle(POST);
    });

    await waitFor(() => {
      expect(cached()).toEqual([
        { liked: true, likes: 13 },
        { liked: true, likes: 13 },
      ]);
    });
    expect(likeRequests()).toEqual([]);
    expect(hook.result.current.pending).toBe(true);

    release();
    await waitFor(() => {
      expect(hook.result.current.pending).toBe(false);
    });
    expect(likeRequests()).toHaveLength(1);
    expect(likeRequests()[0]?.method).toBe('POST');
    expect(cached()).toEqual([
      { liked: true, likes: 13 },
      { liked: true, likes: 13 },
    ]);
    expect(failures).toEqual([]);
  });

  it('unlikes a liked post', async () => {
    const liked = fixturePost({
      counts: { likes: 13, comments: 3, reposts: 0 },
      viewer: { liked: true, reposted: false, isAuthor: false },
    });
    stub.use([
      { method: 'DELETE', path: LIKE_PATH, reply: json(200, { liked: false, likeCount: 12 }) },
    ]);
    queryClient.get().setQueryData(POST_KEY, liked);
    const hook = renderHookWithClient(() => usePostLikeToggle());

    act(() => {
      hook.result.current.toggle(liked);
    });

    await waitFor(() => {
      expect(likeRequests()).toHaveLength(1);
    });
    expect(likeRequests()[0]?.method).toBe('DELETE');
    const now = queryClient.get().getQueryData<PostView>(POST_KEY);
    expect(now?.viewer.liked).toBe(false);
    expect(now?.counts.likes).toBe(12);
  });

  it('puts the like back when the request fails', async () => {
    stub.use([{ method: 'POST', path: LIKE_PATH, reply: apiError(500, 'internal') }]);
    cache([POST]);
    const hook = renderHookWithClient(() => usePostLikeToggle());

    act(() => {
      hook.result.current.toggle(POST);
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'like', code: 'internal' });
    expect(cached()).toEqual([
      { liked: false, likes: 12 },
      { liked: false, likes: 12 },
    ]);
  });

  it('likes the original of a repost', async () => {
    const repost = fixturePost({
      id: '01890000-0000-7000-8000-000000000713',
      kind: 'repost',
      caption: null,
      media: [],
      mediaCount: 0,
      author: fixtureUser({ id: '01890000-0000-7000-8000-000000000702', handle: 'test_bell' }),
      repostOf: { ...POST, repostOf: null },
    });
    stub.use([
      { method: 'POST', path: LIKE_PATH, reply: json(200, { liked: true, likeCount: 13 }) },
    ]);
    cache([repost]);
    const hook = renderHookWithClient(() => usePostLikeToggle());

    act(() => {
      hook.result.current.toggle(repost);
    });

    await waitFor(() => {
      expect(likeRequests()).toHaveLength(1);
    });
    expect(stub.requests.map((request) => request.path)).toEqual([LIKE_PATH]);
    // The original on its page and the repost in the grid both show the like.
    expect(cached()).toEqual([
      { liked: true, likes: 13 },
      { liked: true, likes: 13 },
    ]);
  });

  it('does nothing offline', async () => {
    queryClientFake.setOnline(false);
    stub.use([
      { method: 'POST', path: LIKE_PATH, reply: json(200, { liked: true, likeCount: 13 }) },
    ]);
    cache([POST]);
    const hook = renderHookWithClient(() => usePostLikeToggle());

    act(() => {
      hook.result.current.toggle(POST);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toEqual([]);
    expect(cached()).toEqual([
      { liked: false, likes: 12 },
      { liked: false, likes: 12 },
    ]);
    expect(failures).toEqual([]);
  });
});
