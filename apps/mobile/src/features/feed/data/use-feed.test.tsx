import { ApiError } from '@citizenrun/shared';
import type { FeedPage } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fixtureFeedPage,
  fixtureFeedPost,
  fixtureFeedUuid,
  postItem,
  setLocationItem,
} from '@/lib/optimistic-feed.fixtures';
import { restartFeed } from '@/lib/feed-restart';
import { feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';
import {
  apiError,
  configureTestApiClient,
  installApiStub,
  json,
  TEST_API_ORIGIN,
} from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useFeed } from './use-feed';

const FEED_PATH = '/v1/feed';
const SECOND_CURSOR = 'fixture-cursor-2';
const NEW_SNAPSHOT_ID = fixtureFeedUuid(990);

const PAGE_1 = fixtureFeedPage([setLocationItem(0)], SECOND_CURSOR);
const PAGE_2 = fixtureFeedPage([postItem(1, fixtureFeedPost(11))]);
const FRESH = fixtureFeedPage([setLocationItem(0, NEW_SNAPSHOT_ID)], null, NEW_SNAPSHOT_ID);

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type Answers = {
  first?: (callIndex: number) => StubReply;
  next?: (callIndex: number) => StubReply;
  pull?: () => StubReply;
};

/** Answers GET /v1/feed by its query: a first page, a later page by cursor, or a pull with refresh=1. */
function serveFeed(answers: Answers = {}): void {
  let firstCalls = 0;
  let nextCalls = 0;
  stub.use([
    {
      method: 'GET',
      path: FEED_PATH,
      reply: (request: RecordedRequest) => {
        if (request.query['refresh'] !== undefined) {
          return answers.pull?.() ?? json(200, FRESH);
        }
        if (request.query['cursor'] !== undefined) {
          const index = nextCalls;
          nextCalls += 1;
          return answers.next?.(index) ?? json(200, PAGE_2);
        }
        const index = firstCalls;
        firstCalls += 1;
        return answers.first?.(index) ?? json(200, PAGE_1);
      },
    },
  ]);
}

function feedRequests(): RecordedRequest[] {
  return stub.requests.filter((request) => request.path === FEED_PATH);
}

function urlOf(input: unknown): URL {
  if (input instanceof URL) return input;
  if (input instanceof Request) return new URL(input.url);
  return new URL(String(input), TEST_API_ORIGIN);
}

/** Holds the answers of the requests `match` picks until the returned function is called; each is recorded when sent. */
function holdWhere(match: (url: URL) => boolean): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const response = stubbed(input, init);
    return match(urlOf(input)) ? gate.then(() => response) : response;
  });
  return release;
}

const byCursor = (url: URL): boolean => url.searchParams.has('cursor');

async function mountWithFirstPage() {
  const hook = renderHookWithClient(() => useFeed());
  await waitFor(() => {
    expect(hook.result.current.pages).toHaveLength(1);
  });
  return hook;
}

function cachedPages(hook: Awaited<ReturnType<typeof mountWithFirstPage>>): readonly FeedPage[] {
  return hook.client.getQueryData<FeedInfiniteData>(feedQueryKey())?.pages ?? [];
}

describe('useFeed', () => {
  it('asks for the first page with no cursor and no refresh', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();

    expect(feedRequests()).toHaveLength(1);
    expect(feedRequests()[0]?.query).toEqual({});
    expect(hook.result.current.pages[0]).toEqual(PAGE_1);
    expect(hook.result.current.refreshing).toBe(false);
    expect(hook.result.current.reloading).toBe(false);
    expect(hook.result.current.refreshErrorCode).toBeNull();
  });

  it.each(['focus', 'reconnect', 'remount'])(
    'never replays stale cursors on %s',
    async (trigger) => {
      serveFeed();
      let hook = await mountWithFirstPage();
      act(() => {
        hook.result.current.fetchNext();
      });
      await waitFor(() => {
        expect(hook.result.current.pages).toHaveLength(2);
      });

      act(() => {
        hook.client.setQueryData(feedQueryKey(), hook.result.current.query.data, {
          updatedAt: Date.now() - 25 * 3_600_000,
        });
      });
      hook.rerender();
      expect(hook.result.current.query.isStale).toBe(true);
      if (trigger === 'remount') {
        hook.unmount();
        hook = renderHookWithClient(() => useFeed());
      } else {
        await act(async () => {
          const toggle =
            trigger === 'focus' ? queryClientFake.setFocused : queryClientFake.setOnline;
          toggle(false);
          toggle(true);
          await Promise.resolve();
        });
      }
      expect(feedRequests()).toHaveLength(2);
      expect(hook.result.current.pages).toEqual([PAGE_1, PAGE_2]);
      act(() => {
        hook.result.current.reload();
      });
      await waitFor(() => {
        expect(hook.result.current.pages).toEqual([PAGE_1]);
      });
      expect(feedRequests().map((request) => request.query)).toEqual([
        {},
        { cursor: SECOND_CURSOR },
        {},
      ]);
    },
  );

  it.each(['reload', 'pullRefresh'] as const)(
    'discards a late %s after sign-out',
    async (method) => {
      serveFeed();
      const hook = await mountWithFirstPage();
      const release = holdWhere(() => true);
      act(() => {
        hook.result.current[method]();
      });
      await waitFor(() => {
        expect(feedRequests()).toHaveLength(2);
      });
      hook.unmount();
      hook.client.clear();
      await act(async () => {
        release();
        await Promise.resolve();
      });
      expect(hook.client.getQueryData(feedQueryKey())).toBeUndefined();

      serveFeed({ first: () => json(200, FRESH) });
      const next = await mountWithFirstPage();
      expect(next.result.current.pages).toEqual([FRESH]);
      expect(feedRequests()).toHaveLength(3);
    },
  );

  it('does not overwrite a replacement query even while the original hook is mounted', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();
    const release = holdWhere(() => true);
    act(() => {
      hook.result.current.reload();
    });
    await waitFor(() => {
      expect(feedRequests()).toHaveLength(2);
    });
    hook.client.clear();
    hook.client.setQueryData(feedQueryKey(), { pages: [FRESH], pageParams: [undefined] });
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(cachedPages(hook)).toEqual([FRESH]);
  });

  it('pages by cursor', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();

    act(() => {
      hook.result.current.fetchNext();
    });

    await waitFor(() => {
      expect(hook.result.current.pages).toHaveLength(2);
    });
    expect(feedRequests()[1]?.query).toEqual({ cursor: SECOND_CURSOR });
    expect(hook.result.current.pages).toEqual([PAGE_1, PAGE_2]);
  });

  it('fetchNext does nothing at the end or while fetching', async () => {
    serveFeed({ first: () => json(200, { ...PAGE_1, nextCursor: null }) });
    const ended = await mountWithFirstPage();
    act(() => {
      ended.result.current.fetchNext();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(feedRequests()).toHaveLength(1);
    ended.unmount();
    queryClientFake.reset();

    serveFeed();
    const hook = await mountWithFirstPage();
    const release = holdWhere(byCursor);
    act(() => {
      hook.result.current.fetchNext();
      hook.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.query.isFetchingNextPage).toBe(true);
    });
    act(() => {
      hook.result.current.fetchNext();
    });
    expect(feedRequests().filter((request) => request.query['cursor'] !== undefined)).toHaveLength(
      1,
    );

    release();
    await waitFor(() => {
      expect(hook.result.current.pages).toHaveLength(2);
    });
    expect(feedRequests().filter((request) => request.query['cursor'] !== undefined)).toHaveLength(
      1,
    );
  });

  it('only pullRefresh sends refresh=1', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();
    act(() => {
      hook.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.pages).toHaveLength(2);
    });

    act(() => {
      hook.result.current.pullRefresh();
    });
    expect(hook.result.current.refreshing).toBe(true);
    await waitFor(() => {
      expect(hook.result.current.refreshing).toBe(false);
    });
    const pull = feedRequests().at(-1);
    // refresh=1 and no cursor.
    expect(Object.entries(pull?.query ?? {})).toEqual([['refresh', '1']]);
    expect(cachedPages(hook)).toEqual([FRESH]);
    expect(hook.client.getQueryData<FeedInfiniteData>(feedQueryKey())?.pageParams).toEqual([
      undefined,
    ]);

    act(() => {
      hook.result.current.reload();
    });
    expect(hook.result.current.reloading).toBe(true);
    await waitFor(() => {
      expect(hook.result.current.reloading).toBe(false);
    });
    expect(feedRequests().at(-1)?.query).toEqual({});
    expect(cachedPages(hook)).toEqual([PAGE_1]);

    const withRefresh = feedRequests().filter((request) => request.query['refresh'] !== undefined);
    expect(withRefresh).toEqual([pull]);
  });

  it('a 409 on a later page reloads the first page', async () => {
    serveFeed({
      first: (index) => json(200, index === 0 ? PAGE_1 : FRESH),
      next: () => apiError(409, 'snapshot_expired'),
    });
    const hook = await mountWithFirstPage();

    act(() => {
      hook.result.current.fetchNext();
    });

    await waitFor(() => {
      expect(feedRequests()).toHaveLength(3);
    });
    expect(feedRequests()[2]?.query).toEqual({});
    await waitFor(() => {
      expect(cachedPages(hook)).toEqual([FRESH]);
    });
    expect(hook.result.current.query.isFetchNextPageError).toBe(false);
  });

  it("a 409 reloads also when the query's own fetchNextPage asked", async () => {
    serveFeed({
      first: (index) => json(200, index === 0 ? PAGE_1 : FRESH),
      next: () => apiError(409, 'snapshot_expired'),
    });
    const hook = await mountWithFirstPage();

    act(() => {
      void hook.result.current.query.fetchNextPage();
    });

    await waitFor(() => {
      expect(cachedPages(hook)).toEqual([FRESH]);
    });
    expect(feedRequests().map((request) => request.query)).toEqual([
      {},
      { cursor: SECOND_CURSOR },
      {},
    ]);
  });

  describe('after a change of what the feed is made from', () => {
    const answers: Answers = {
      first: (index) => json(200, index === 0 ? PAGE_1 : FRESH),
      pull: () => json(200, PAGE_1),
    };

    it('drops every page at once and asks for the first one', async () => {
      serveFeed(answers);
      const hook = await mountWithFirstPage();
      act(() => {
        hook.result.current.fetchNext();
      });
      await waitFor(() => {
        expect(hook.result.current.pages).toHaveLength(2);
      });

      act(() => {
        restartFeed(hook.client);
      });
      expect(cachedPages(hook)).toEqual([]);

      await waitFor(() => {
        expect(cachedPages(hook)).toEqual([FRESH]);
      });
      expect(feedRequests().map((request) => request.query)).toEqual([
        {},
        { cursor: SECOND_CURSOR },
        {},
      ]);
    });

    it('a later page asked for before it never lands', async () => {
      serveFeed(answers);
      const hook = await mountWithFirstPage();
      const release = holdWhere(byCursor);
      act(() => {
        hook.result.current.fetchNext();
      });
      await waitFor(() => {
        expect(feedRequests()).toHaveLength(2);
      });

      act(() => {
        restartFeed(hook.client);
      });
      await waitFor(() => {
        expect(cachedPages(hook)).toEqual([FRESH]);
      });
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(cachedPages(hook)).toEqual([FRESH]);
    });

    it('a pull asked for before it never lands', async () => {
      serveFeed(answers);
      const hook = await mountWithFirstPage();
      const release = holdWhere((url) => url.searchParams.has('refresh'));
      act(() => {
        hook.result.current.pullRefresh();
      });
      await waitFor(() => {
        expect(feedRequests()).toHaveLength(2);
      });

      act(() => {
        restartFeed(hook.client);
      });
      await waitFor(() => {
        expect(cachedPages(hook)).toEqual([FRESH]);
      });
      act(() => {
        release();
      });
      await waitFor(() => {
        expect(hook.result.current.refreshing).toBe(false);
      });
      expect(cachedPages(hook)).toEqual([FRESH]);
      expect(hook.result.current.refreshErrorCode).toBeNull();
    });

    it('shows no old page when the first one cannot be had', async () => {
      serveFeed({
        first: (index) => (index === 0 ? json(200, PAGE_1) : apiError(429, 'rate_limited')),
      });
      const hook = await mountWithFirstPage();
      act(() => {
        restartFeed(hook.client);
      });
      await waitFor(() => {
        expect(hook.result.current.query.isError).toBe(true);
      });
      expect(hook.result.current.pages).toEqual([]);
    });
  });

  it('a 429 continuation stays a failed next page', async () => {
    serveFeed({ next: () => apiError(429, 'rate_limited') });
    const hook = await mountWithFirstPage();

    act(() => {
      hook.result.current.fetchNext();
    });

    await waitFor(() => {
      expect(hook.result.current.query.isFetchNextPageError).toBe(true);
    });
    const error = hook.result.current.query.error;
    expect(error instanceof ApiError && error.code).toBe('rate_limited');
    expect(feedRequests()).toHaveLength(2);
    expect(hook.result.current.pages).toEqual([PAGE_1]);

    act(() => {
      hook.result.current.retryNext();
    });
    await waitFor(() => {
      expect(feedRequests()).toHaveLength(3);
    });
    expect(feedRequests()[2]?.query).toEqual({ cursor: SECOND_CURSOR });
  });

  it('a cancelled next page is asked again', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();
    const release = holdWhere(byCursor);

    act(() => {
      hook.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.query.isFetchingNextPage).toBe(true);
    });
    await act(async () => {
      await hook.client.cancelQueries({ queryKey: feedQueryKey() });
    });

    await waitFor(() => {
      expect(feedRequests()).toHaveLength(3);
    });
    expect(feedRequests()[2]?.query).toEqual({ cursor: SECOND_CURSOR });
    release();
    await waitFor(() => {
      expect(hook.result.current.pages).toEqual([PAGE_1, PAGE_2]);
    });
  });

  it('a failed pullRefresh keeps the pages', async () => {
    serveFeed({ pull: () => apiError(500, 'internal') });
    const hook = await mountWithFirstPage();
    const before = hook.result.current.pages;

    act(() => {
      hook.result.current.pullRefresh();
    });

    await waitFor(() => {
      expect(hook.result.current.refreshErrorCode).toBe('internal');
    });
    expect(hook.result.current.refreshing).toBe(false);
    expect(hook.result.current.pages).toBe(before);
    expect(cachedPages(hook)).toEqual([PAGE_1]);
  });

  it('a pull during a next-page fetch keeps the new snapshot', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();
    const release = holdWhere(
      (url) => url.searchParams.has('cursor') || url.searchParams.has('refresh'),
    );

    act(() => {
      hook.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.query.isFetchingNextPage).toBe(true);
    });
    act(() => {
      hook.result.current.pullRefresh();
    });
    await waitFor(() => {
      expect(feedRequests()).toHaveLength(3);
    });
    expect(hook.result.current.refreshing).toBe(true);

    // While the pull is in flight a next page is not asked for.
    act(() => {
      hook.result.current.fetchNext();
      hook.result.current.retryNext();
    });
    expect(feedRequests()).toHaveLength(3);

    release();
    await waitFor(() => {
      expect(hook.result.current.refreshing).toBe(false);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      feedRequests().filter((request) => request.query['cursor'] === SECOND_CURSOR),
    ).toHaveLength(1);
    expect(cachedPages(hook)).toEqual([FRESH]);
    expect(hook.result.current.pages).toEqual([FRESH]);
  });

  it('discards an old cursor started directly on the query during a pull', async () => {
    serveFeed();
    const hook = await mountWithFirstPage();
    const releasePull = holdWhere((url) => url.searchParams.has('refresh'));
    act(hook.result.current.pullRefresh);
    await waitFor(() => {
      expect(feedRequests()).toHaveLength(2);
    });
    const releaseCursor = holdWhere(byCursor);
    const cursor = hook.result.current.query.fetchNextPage();
    await waitFor(() => {
      expect(hook.result.current.query.isFetchingNextPage).toBe(true);
    });
    releasePull();
    await waitFor(() => {
      expect(hook.result.current.refreshing).toBe(false);
    });
    await act(async () => {
      releaseCursor();
      await cursor;
    });
    expect(cachedPages(hook)).toEqual([FRESH]);
    expect(feedRequests()).toHaveLength(3);
  });
});
