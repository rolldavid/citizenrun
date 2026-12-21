import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setFeedEventSink } from '@/lib/navigation';
import type { FeedOrigin } from '@/lib/navigation';
import {
  fixtureFeedData,
  fixtureFeedPage,
  fixtureFeedPost,
  FIXTURE_SNAPSHOT_ID,
  postItem,
  setLocationItem,
} from '@/lib/optimistic-feed.fixtures';
import { feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useFeed } from './use-feed';
import { useHideFeedItem } from './use-hide-feed-item';
import type { HideResult } from './use-hide-feed-item';

const HIDE_PATH = '/v1/feed/hide';
const POST = fixtureFeedPost(30);
const KEY = `post:${POST.id}`;
const TARGET: FeedOrigin = { snapshotId: FIXTURE_SNAPSHOT_ID, position: 0, itemKey: KEY };
const NO_CONTENT: StubReply = { kind: 'empty', status: 204 };

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Key K in pages 1 and 2, as a snapshot holds a post twice when a continuation repeats it. */
function cachedFeed(): FeedInfiniteData {
  return fixtureFeedData([
    fixtureFeedPage([postItem(0, POST), setLocationItem(1)], 'next'),
    fixtureFeedPage([postItem(2, POST)]),
  ]);
}

function mount() {
  const hook = renderHookWithClient(() => useHideFeedItem());
  const feed = cachedFeed();
  hook.client.setQueryData(feedQueryKey(), feed);
  return { hook, feed };
}

function cachedKeys(hook: ReturnType<typeof mount>['hook']): string[][] {
  const data = hook.client.getQueryData<FeedInfiniteData>(feedQueryKey());
  return (data?.pages ?? []).map((page) => page.items.map((item) => item.key));
}

/** Holds every answer until the returned function is called. */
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

describe('useHideFeedItem', () => {
  it('rejects an offline hide immediately and leaves nothing to send on reconnect', async () => {
    const { hook, feed } = mount();
    queryClientFake.setOnline(false);
    await act(async () => {
      await expect(hook.result.current.hide(TARGET)).resolves.toMatchObject({ ok: false });
    });
    expect(hook.result.current.pendingKeys.size).toBe(0);
    expect(hook.client.getMutationCache().getAll()).toHaveLength(0);
    await act(async () => {
      queryClientFake.setOnline(true);
      await hook.client.resumePausedMutations();
    });
    expect(stub.requests).toHaveLength(0);
    expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
  });

  it('does not hide a matching key in a replacement session', async () => {
    stub.use([{ method: 'POST', path: HIDE_PATH, reply: NO_CONTENT }]);
    const { hook } = mount();
    const release = holdRequests();
    let result: Promise<HideResult> | undefined;
    act(() => {
      result = hook.result.current.hide(TARGET);
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    hook.client.clear();
    const replacement = cachedFeed();
    hook.client.setQueryData(feedQueryKey(), replacement);
    await act(async () => {
      release();
      await result;
    });
    expect(hook.client.getQueryData(feedQueryKey())).toBe(replacement);
  });

  it('removes the key from every page after the server answers', async () => {
    stub.use([{ method: 'POST', path: HIDE_PATH, reply: NO_CONTENT }]);
    const { hook } = mount();

    let result: HideResult | undefined;
    await act(async () => {
      result = await hook.result.current.hide(TARGET);
    });

    expect(result).toEqual({ ok: true });
    expect(cachedKeys(hook)).toEqual([['prompt:set_location'], []]);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'POST',
      path: HIDE_PATH,
      body: { snapshotId: FIXTURE_SNAPSHOT_ID, position: 0, itemKey: KEY },
    });
    expect(hook.result.current.pendingKeys.size).toBe(0);
  });

  it('keeps a confirmed hide when an outstanding cursor returns', async () => {
    stub.use([
      {
        method: 'GET',
        path: '/v1/feed',
        reply: (_, index) =>
          json(
            200,
            index
              ? fixtureFeedPage([postItem(1, POST)])
              : fixtureFeedPage([postItem(0, POST)], 'next'),
          ),
      },
      { method: 'POST', path: HIDE_PATH, reply: NO_CONTENT },
    ]);
    const hook = renderHookWithClient(() => ({ feed: useFeed(), ...useHideFeedItem() }));
    await waitFor(() => {
      expect(hook.result.current.feed.pages).toHaveLength(1);
    });
    const stubbed = globalThis.fetch;
    const release = holdRequests();
    act(() => {
      hook.result.current.feed.fetchNext();
    });
    await waitFor(() => {
      expect(stub.requests[1]?.query).toEqual({ cursor: 'next' });
    });
    vi.stubGlobal('fetch', stubbed);
    await act(async () => {
      await expect(hook.result.current.hide(TARGET)).resolves.toEqual({ ok: true });
      release();
    });
    await waitFor(() => {
      expect(hook.result.current.feed.pages).toHaveLength(2);
    });
    expect(hook.result.current.feed.pages.map((page) => page.items)).toEqual([[], []]);
  });

  it('is not optimistic', async () => {
    stub.use([{ method: 'POST', path: HIDE_PATH, reply: NO_CONTENT }]);
    const { hook, feed } = mount();
    const release = holdRequests();

    let first: Promise<HideResult> | undefined;
    act(() => {
      first = hook.result.current.hide(TARGET);
    });

    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    expect(hook.result.current.pendingKeys.has(KEY)).toBe(true);
    expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
    // A second hide of the pending key is the same request.
    expect(hook.result.current.hide(TARGET)).toBe(first);
    expect(stub.requests).toHaveLength(1);

    release();
    await act(async () => {
      await expect(first).resolves.toEqual({ ok: true });
    });
    expect(hook.result.current.pendingKeys.has(KEY)).toBe(false);
    expect(cachedKeys(hook)).toEqual([['prompt:set_location'], []]);
  });

  it('keeps the item on failure', async () => {
    stub.use([{ method: 'POST', path: HIDE_PATH, reply: apiError(403, 'account_suspended') }]);
    const { hook, feed } = mount();

    let result: HideResult | undefined;
    await act(async () => {
      result = await hook.result.current.hide(TARGET);
    });

    expect(result).toEqual({ ok: false, code: 'account_suspended' });
    expect(hook.client.getQueryData(feedQueryKey())).toBe(feed);
    expect(hook.result.current.pendingKeys.size).toBe(0);
  });

  it('sends nothing to the events endpoint', async () => {
    stub.use([{ method: 'POST', path: HIDE_PATH, reply: NO_CONTENT }]);
    const sink = vi.fn();
    const clear = setFeedEventSink(sink);
    const { hook } = mount();

    await act(async () => {
      await hook.result.current.hide(TARGET);
    });

    clear();
    expect(sink).not.toHaveBeenCalled();
    expect(stub.requests.map((request) => request.path)).toEqual([HIDE_PATH]);
  });
});
