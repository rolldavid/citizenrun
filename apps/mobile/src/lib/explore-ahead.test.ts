import { getListExploreInfiniteQueryKey } from '@citizenrun/shared/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as QueryClientModule from '@/platform/query-client';
import { installApiStub, json } from '@/test/api-stub';

import type * as ExploreAhead from './explore-ahead';
import { OPENING_LIST } from './explore-opening';

const routes = vi.hoisted(() => ({ load: vi.fn<(file: string) => Promise<object>>() }));
vi.mock('expo-router/_ctx', () => ({ ctx: routes.load }));

const KEY = getListExploreInfiniteQueryKey(OPENING_LIST);
const PAGE = { items: [], nextCursor: null };
let ahead: typeof ExploreAhead;
let queryClient: (typeof QueryClientModule)['queryClient'];

beforeEach(async () => {
  vi.resetModules();
  routes.load.mockReset().mockResolvedValue({});
  // Each test has the modules of a page just opened.
  (await import('@/test/api-stub')).configureTestApiClient();
  ({ queryClient } = await import('@/platform/query-client'));
  ahead = await import('./explore-ahead');
});
afterEach(() => {
  queryClient.get().clear();
  vi.unstubAllGlobals();
});

describe('Explore made ready ahead', () => {
  it('loads the code of its route once', async () => {
    expect(ahead.isExploreLoaded()).toBe(false);
    await Promise.all([ahead.loadExploreAhead(), ahead.loadExploreAhead()]);
    expect(routes.load).toHaveBeenCalledExactlyOnceWith('./(tabs)/explore.tsx');
    expect(ahead.isExploreLoaded()).toBe(true);
  });

  it('tries again after code that did not come', async () => {
    routes.load.mockRejectedValueOnce(new Error('offline'));
    await ahead.loadExploreAhead();
    expect(ahead.isExploreLoaded()).toBe(false);
    await ahead.loadExploreAhead();
    expect(ahead.isExploreLoaded()).toBe(true);
  });

  it('asks once for the list Explore opens with, and puts it where Explore looks', async () => {
    const stub = installApiStub([{ method: 'GET', path: '/v1/explore', reply: json(200, PAGE) }]);
    await Promise.all([ahead.askExploreAhead(), ahead.askExploreAhead()]);
    expect(stub.requests).toHaveLength(1);
    expect(queryClient.get().getQueryData(KEY)).toMatchObject({ pages: [PAGE] });
  });

  it('leaves nothing behind when the list does not come', async () => {
    installApiStub([
      {
        method: 'GET',
        path: '/v1/explore',
        reply: json(503, { error: { code: 'unavailable', message: 'x', fields: {} } }),
      },
    ]);
    await ahead.askExploreAhead();
    expect(queryClient.get().getQueryState(KEY)).toBeUndefined();
  });
});
