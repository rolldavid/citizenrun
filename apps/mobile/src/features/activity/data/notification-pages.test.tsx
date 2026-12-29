import type { NotificationView } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveThread } from '@/lib/realtime';
import { createDispatcher } from '@/lib/realtime/dispatch';
import { liveKeys } from '@/lib/realtime/query-keys';
import { WHOLE_LISTS_MS } from '@/lib/realtime/page-events';
import { loadPageReads } from '@/lib/realtime/page-reads-loader';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { ACTIVITY_PAGE_SIZE, notificationKey, useNotificationPages } from './notification-pages';

const LIST = '/v1/notifications';
const DAY = Date.parse('2026-11-16T00:00:00.000Z');

/** A like of post `post`, whose newest row came `minute` minutes into the day. */
function like(post: number, minute: number, count = 1): NotificationView {
  const at = DAY + minute * 60_000;
  const hex = at.toString(16).padStart(12, '0');
  return {
    id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000005c00`,
    createdAt: new Date(at).toISOString(),
    read: false,
    pinned: false,
    count,
    actors: [fixtureUser({ id: '01890000-0000-7000-8000-000000005c02', handle: 'test_other' })],
    actorCount: count,
    type: 'like',
    post: {
      id: `01890000-0000-7000-8000-${String(5_000 + post).padStart(12, '0')}`,
      kind: 'post',
      thumb: null,
    },
  };
}

let stub: ApiStub;
let rows: NotificationView[];

const realTimeout = globalThis.setTimeout;
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await new Promise((resolve) => realTimeout(resolve, 0));
      await vi.advanceTimersByTimeAsync(1);
    });
  }
}

async function open(pages: number) {
  const hook = renderHookWithClient(() => {
    const { data, fetchNextPage } = useNotificationPages();
    return { data, fetchNextPage };
  });
  await advance(0);
  for (let page = 1; page < pages; page += 1) {
    await act(async () => {
      await hook.result.current.fetchNextPage();
    });
  }
  await advance(0);
  stub.requests.length = 0;
  return () => hook.result.current.data?.pages.flatMap((page) => page.items) ?? [];
}

beforeAll(async () => {
  await loadPageReads();
});

beforeEach(() => {
  vi.useFakeTimers();
  stub = installApiStub([
    {
      method: 'GET',
      path: LIST,
      reply: ({ query }) => {
        const after = query['cursor'];
        const left = [...rows]
          .sort((a, b) => (a.id < b.id ? 1 : -1))
          .filter((row) => after === undefined || row.id < after);
        const items = left.slice(0, ACTIVITY_PAGE_SIZE);
        const nextCursor = left.length > items.length ? (items.at(-1)?.id ?? null) : null;
        return json(200, { items, nextCursor, pinned: [] });
      },
    },
  ]);
  configureTestApiClient();
  rows = Array.from({ length: 70 }, (_, post) => like(post, post));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the reads of Activity', () => {
  it('a notification reads the first page, and a group that got a new row stands once', async () => {
    const shown = await open(3);
    expect(shown()).toHaveLength(60);

    // One more like of a post on the third page: the group moves to the top with a new id.
    const joined = like(20, 300, 2);
    rows = rows.map((row) => (row.id === like(20, 20).id ? joined : row));
    act(() => {
      createDispatcher(queryClient.get(), liveThread).dispatch({
        type: 'notification',
        unreadNotifications: 71,
      });
    });
    await advance(0);
    expect(stub.requests).toHaveLength(1);
    expect(shown()[0]).toEqual(joined);
    expect(shown()).toHaveLength(60);
    expect(new Set(shown().map(notificationKey)).size).toBe(60);
  });

  it('a reconnect reads every page, a second soon after it the first, and the rest later', async () => {
    const shown = await open(3);
    const dispatcher = createDispatcher(queryClient.get(), liveThread);
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(stub.requests).toHaveLength(3);

    stub.requests.length = 0;
    rows = rows.map((row) => ({ ...row, read: true }));
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(stub.requests).toHaveLength(1);
    await advance(WHOLE_LISTS_MS);
    expect(stub.requests).toHaveLength(4);
    expect(shown().every((row) => row.read)).toBe(true);
  });

  it('a read of every page that fails on a later one, moved by a new row, stays asked for', async () => {
    const shown = await open(3);
    rows = [...rows.map((row) => ({ ...row, read: true })), like(100, 400)];
    const { fetch: answered } = globalThis;
    let reads = 0;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      reads += 1;
      return reads === 2 ? Promise.reject(new TypeError('network')) : answered(...args);
    });
    act(() => {
      void queryClient.get().invalidateQueries();
    });
    await advance(5_000);
    expect(reads).toBe(2);

    act(() => {
      createDispatcher(queryClient.get(), liveThread).dispatch({
        type: 'notification',
        unreadNotifications: 71,
      });
    });
    await advance(0);
    expect(reads).toBe(5);
    expect(shown().every((row) => row.read || row.id === like(100, 400).id)).toBe(true);
  });

  it('what one session put off is not read in the next', async () => {
    await open(3);
    const dispatcher = createDispatcher(queryClient.get(), liveThread);
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    stub.requests.length = 0;
    // Another person signs in.
    queryClient.get().removeQueries({ queryKey: liveKeys.me() });
    queryClient.get().setQueryData(liveKeys.me(), fixtureMe());
    await advance(WHOLE_LISTS_MS);
    expect(stub.requests).toHaveLength(0);
    // The next session's first reconnect is whole at once.
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(stub.requests).toHaveLength(3);
  });

  it("a failed read of the first page leaves the next whole, and an event's is tried again alone", async () => {
    // Tried again as the app's own client does.
    queryClient
      .get()
      .setDefaultOptions({ queries: { retry: 2, retryDelay: 1_000, gcTime: Infinity } });
    await open(3);
    const { fetch: answered } = globalThis;
    let fails = 1;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      if (fails === 0) return answered(...args);
      fails -= 1;
      stub.requests.push({
        method: 'GET',
        path: LIST,
        query: {},
        body: undefined,
        hasSignal: true,
      });
      return Promise.reject(new TypeError('network'));
    });
    const dispatcher = createDispatcher(queryClient.get(), liveThread);
    const notify = (): void => {
      act(() => {
        dispatcher.dispatch({ type: 'notification', unreadNotifications: 71 });
      });
    };
    notify();
    await advance(10_000);
    expect(stub.requests).toHaveLength(2);

    // Failed for good.
    fails = 10;
    notify();
    await advance(30_000);
    fails = 0;
    stub.requests.length = 0;
    act(() => {
      void queryClient.get().invalidateQueries();
    });
    await advance(0);
    expect(stub.requests).toHaveLength(3);
  });
});
