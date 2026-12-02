import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { meQueryKey, writeMeToCache } from '@/features/system';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { hapticsFake } from '@/test/platform/haptics';

import { READ_BATCH, markNotificationsReadByIds } from './mark-read';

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

function ids(count: number): string[] {
  return Array.from(
    { length: count },
    (_each, index) => `01890000-0000-7000-8000-${String(5000 + index).padStart(12, '0')}`,
  );
}

function answer(reply: StubReply | ((callIndex: number) => StubReply)): void {
  stub.use([
    {
      method: 'POST',
      path: PATH,
      reply: (_request, callIndex) => (typeof reply === 'function' ? reply(callIndex) : reply),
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

describe('markNotificationsReadByIds', () => {
  it('posts ids in batches of fifty', async () => {
    answer(json(200, { unread: 0 }));
    const all = ids(120);
    await expect(markNotificationsReadByIds(client, all)).resolves.toEqual([]);
    expect(READ_BATCH).toBe(50);
    expect(stub.requests.map((request) => [request.method, request.path])).toEqual([
      ['POST', PATH],
      ['POST', PATH],
      ['POST', PATH],
    ]);
    expect(stub.requests.map((request) => request.body)).toEqual([
      { ids: all.slice(0, 50) },
      { ids: all.slice(50, 100) },
      { ids: all.slice(100, 120) },
    ]);
  });

  it("writes the server's count into Me", async () => {
    const me = fixtureMe({ unreadNotifications: 9 });
    writeMeToCache(client, me);
    answer(json(200, { unread: 7 }));
    await markNotificationsReadByIds(client, ids(2));
    expect(client.getQueryData(meQueryKey())).toEqual({ ...me, unreadNotifications: 7 });
  });

  it('makes no request for no ids', async () => {
    answer(json(200, { unread: 0 }));
    await expect(markNotificationsReadByIds(client, [])).resolves.toEqual([]);
    expect(stub.requests).toEqual([]);
  });

  it('reports failed ids and stays quiet', async () => {
    const failures: unknown[] = [];
    const unsubscribe = subscribeOptimisticFailures((failure) => {
      failures.push(failure);
    });
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    writeMeToCache(client, fixtureMe({ unreadNotifications: 60 }));
    answer((callIndex) =>
      callIndex === 0 ? json(200, { unread: 50 }) : apiError(403, 'account_suspended'),
    );
    const all = ids(100);
    await expect(markNotificationsReadByIds(client, all)).resolves.toEqual(all.slice(50, 100));
    expect(stub.requests).toHaveLength(2);
    expect(client.getQueryData(meQueryKey())).toMatchObject({ unreadNotifications: 50 });
    // Nothing reaches the toast host: no failure report, no warning haptic, no log.
    expect(failures).toEqual([]);
    expect(hapticsFake.calls).toEqual([]);
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
    unsubscribe();
  });

  it('a network failure is reported the same way', async () => {
    answer({ kind: 'network_error' });
    const some = ids(3);
    await expect(markNotificationsReadByIds(client, some)).resolves.toEqual(some);
  });
});
