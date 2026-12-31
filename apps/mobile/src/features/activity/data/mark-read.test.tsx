import type { NotificationView, NotificationsPage } from '@citizenrun/shared';
import { getListNotificationsInfiniteQueryKey } from '@citizenrun/shared/api';
import { QueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { meQueryKey, writeMeToCache } from '@/features/system';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { hapticsFake } from '@/test/platform/haptics';

import { markActivityRead } from './mark-read';
import { ACTIVITY_PAGE_SIZE } from './notification-pages';

// The system feature's index also loads its screens: the web builds of these two libraries, as its
// own tests use. That index loads expo at import, which the unit project cannot, so this file is a
// dom:mobile test.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const PATH = '/v1/notifications/read';

let stub: ApiStub;
let client: QueryClient;

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(5000 + n).padStart(12, '0')}`;
}

function row(n: number, read = false): NotificationView {
  return {
    id: id(n),
    createdAt: '2027-03-05T15:00:00.000Z',
    read,
    pinned: false,
    count: 1,
    actors: [],
    actorCount: 0,
    type: 'report_outcome',
    reportId: id(900),
    outcome: 'actioned',
  };
}

const KEY = getListNotificationsInfiniteQueryKey({ limit: ACTIVITY_PAGE_SIZE });

/** The numbers of the rows the cached list shows as unread. */
function unreadRows(): string[] {
  const list = client.getQueryData<InfiniteData<NotificationsPage>>(KEY);
  return (list?.pages ?? [])
    .flatMap((page) => [...page.pinned, ...page.items])
    .filter((each) => !each.read)
    .map((each) => each.id);
}

function answer(reply: StubReply): void {
  stub.use([
    {
      method: 'POST',
      path: PATH,
      reply,
    },
  ]);
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  client.clear();
});

describe('markActivityRead', () => {
  beforeEach(() => {
    client.setQueryData<InfiniteData<NotificationsPage>>(KEY, {
      pages: [
        { items: [row(8), row(6), row(5, true)], pinned: [row(7)], nextCursor: 'next' },
        { items: [row(4)], pinned: [], nextCursor: null },
      ],
      pageParams: [undefined, 'next'],
    });
    writeMeToCache(client, fixtureMe({ unreadNotifications: 9 }));
  });

  it('takes the mark off one row at once, and writes the count of the server into Me', async () => {
    answer(json(200, { unread: 7 }));
    const marking = markActivityRead(client, { id: id(6) });
    expect(unreadRows()).toEqual([id(7), id(8), id(4)]);
    await expect(marking).resolves.toBe(true);
    expect(stub.requests.map(({ method, path, body }) => [method, path, body])).toEqual([
      ['POST', PATH, { ids: [id(6)] }],
    ]);
    expect(client.getQueryData(meQueryKey())).toMatchObject({ unreadNotifications: 7 });
  });

  it('marks every row up to the one given, on every page, and none after it', async () => {
    answer(json(200, { unread: 1 }));
    const marking = markActivityRead(client, { upTo: id(7) });
    // The count goes at once, and the server's follows.
    expect(client.getQueryData(meQueryKey())).toMatchObject({ unreadNotifications: 0 });
    await expect(marking).resolves.toBe(true);
    expect(client.getQueryData(meQueryKey())).toMatchObject({ unreadNotifications: 1 });
    expect(stub.requests.map((request) => request.body)).toEqual([{ upTo: id(7) }]);
    // The row that came later stays unread.
    expect(unreadRows()).toEqual([id(8)]);
  });

  it('puts the marks back when the server does not answer, and stays quiet', async () => {
    const failures: unknown[] = [];
    const unsubscribe = subscribeOptimisticFailures((failure) => {
      failures.push(failure);
    });
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    const before = unreadRows();
    for (const reply of [apiError(403, 'account_suspended'), { kind: 'network_error' } as const]) {
      answer(reply);
      await expect(markActivityRead(client, { upTo: id(8) })).resolves.toBe(false);
      // The row that was read before is not unread now.
      expect(unreadRows()).toEqual(before);
    }
    expect(client.getQueryData(meQueryKey())).toMatchObject({ unreadNotifications: 9 });
    expect(failures).toEqual([]);
    expect(hapticsFake.calls).toEqual([]);
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
    unsubscribe();
  });

  it('marks on the server with no list in the cache', async () => {
    client.removeQueries({ queryKey: KEY });
    answer(json(200, { unread: 0 }));
    await expect(markActivityRead(client, { id: id(6) })).resolves.toBe(true);
    expect(client.getQueryData(KEY)).toBeUndefined();
  });
});
