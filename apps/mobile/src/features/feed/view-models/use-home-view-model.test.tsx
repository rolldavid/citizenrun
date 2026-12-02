import type { Me, OfficeDetail, OfficeListPage, OfficeSummary } from '@citizenrun/shared';
import { getGetOfficeQueryKey, getListOfficesInfiniteQueryKey } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { officeFixtures } from '@/features/office';
import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import type { HomeOfficesData, HomeOfficesViewModel } from './home.types';
import { useHomeViewModel } from './use-home-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system and office features' indexes also export their screens. react-native-safe-area-context
// 5.11.1 and react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone
// files; the module builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const LIST_PATH = '/v1/offices';

const WITH_PLACE: Me['location'] = {
  isSet: true,
  precision: 'exact',
  districtCount: 4,
  bbox: null,
  placeName: 'Fixture City',
  officeCount: 3,
  needsConfirmation: false,
};

function office(n: number, viewer: Partial<OfficeSummary['viewer']> = {}): OfficeSummary {
  const base = fixtureOfficeSummary();
  return {
    ...base,
    id: `01890000-0000-7000-8000-${String(600 + n).padStart(12, '0')}`,
    slug: `zz-fixture-office-${String(n)}`,
    viewer: { ...base.viewer, ...viewer },
  };
}

function page(items: OfficeSummary[], nextCursor: string | null = null): OfficeListPage {
  return { items, nextCursor, total: null };
}

const THREE = page([office(1), office(2), office(3)]);

function listRoute(reply: StubReply | ((cursor: string | undefined, index: number) => StubReply)) {
  return {
    method: 'GET',
    path: LIST_PATH,
    reply: (request, index) =>
      typeof reply === 'function' ? reply(request.query.cursor, index) : reply,
  } satisfies StubRoute;
}

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  failures.length = 0;
  unsubscribe = subscribeOptimisticFailures((failure) => failures.push(failure));
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

function dataOf(vm: HomeOfficesViewModel): HomeOfficesData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

function mount(me: Me | null = fixtureMe({ location: WITH_PLACE })) {
  if (me !== null) writeMeToCache(queryClient.get(), me);
  return renderHookWithClient(() => useHomeViewModel());
}

async function loaded(me?: Me) {
  const hook = mount(me);
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

/** Holds every POST until the returned function is called; other requests go straight through. */
function holdPosts(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      await gate;
    }
    return stubbed(input, init);
  });
  return release;
}

function requests(method: string, path: string) {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

/** The office page's fixture detail, cached as E-OFF-01 would leave it. */
function fixtureDetail(): OfficeDetail {
  const vm = officeFixtures.officeReady;
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.office;
}

function cachedList(): InfiniteData<OfficeListPage> | undefined {
  return queryClient.get().getQueryData(getListOfficesInfiniteQueryKey());
}

describe('useHomeViewModel', () => {
  it("shows the offices of the viewer's districts", async () => {
    stub.use([listRoute(json(200, THREE))]);
    const hook = await loaded();

    const data = dataOf(hook.result.current);
    expect(data.kind).toBe('offices');
    expect(data.scope).toBe('mine');
    expect(data.offices.status).toBe('end');
    expect(data.offices.items.map((item) => item.office.id)).toEqual(
      THREE.items.map((item) => item.id),
    );
    expect(data.offices.items[0]?.actions.runState).toBe('idle');
    expect(data.setLocationHref).toBe('/settings/location');
    expect(requests('GET', LIST_PATH).map((request) => request.query)).toEqual([{}]);
  });

  it('shows the nation without a location', async () => {
    stub.use([listRoute(json(200, page([office(1)], 'c2')))]);
    const hook = await loaded(fixtureMe());

    const data = dataOf(hook.result.current);
    expect(data.scope).toBe('nation');
    expect(data.offices.status).toBe('ready');
    // The scope comes from Me; the request names none.
    expect(requests('GET', LIST_PATH)[0]?.query).toEqual({});
  });

  it('shows the loading, offline and error states', async () => {
    stub.use([listRoute(apiError(500, 'internal'))]);
    const failing = mount();
    expect(failing.result.current.status).toBe('loading');
    await waitFor(() => {
      expect(failing.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
    failing.unmount();

    queryClientFake.reset();
    stub.use([listRoute(json(200, THREE))]);
    act(() => {
      queryClientFake.setOnline(false);
    });
    const offline = mount();
    expect(offline.result.current.status).toBe('offline');
    expect(requests('GET', LIST_PATH)).toHaveLength(1);
  });

  it('loads the next page at the end of the list', async () => {
    stub.use([
      listRoute((cursor) =>
        json(200, cursor === undefined ? page([office(1)], 'c2') : page([office(2)])),
      ),
    ]);
    const hook = await loaded();
    const before = dataOf(hook.result.current).offices.items[0];

    act(() => {
      dataOf(hook.result.current).offices.onEndReached();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.status).toBe('end');
    });
    expect(dataOf(hook.result.current).offices.items.map((item) => item.office.id)).toEqual([
      office(1).id,
      office(2).id,
    ]);
    expect(requests('GET', LIST_PATH).map((request) => request.query)).toEqual([
      {},
      { cursor: 'c2' },
    ]);
    // The entry already shown is the same object as before.
    expect(dataOf(hook.result.current).offices.items[0]?.office).toBe(before?.office);
  });

  it('Home offices can be run', async () => {
    setSessionPresence('present');
    const listed = office(1);
    const detail = fixtureDeclarationDetail(listed);
    const runPath = `/v1/offices/${listed.id}/run`;
    stub.use([
      listRoute(json(200, page([listed, office(2)]))),
      { method: 'POST', path: runPath, reply: json(201, detail) },
    ]);
    const hook = await loaded();
    const first = dataOf(hook.result.current).offices.items[0];
    expect(first?.actions.runState).toBe('idle');

    act(() => {
      first?.actions.onRun();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items[0]?.actions.runState).toBe('running');
    });
    expect(requests('POST', runPath)).toHaveLength(1);
    expect(requests('POST', runPath)[0]?.body).toEqual({});
    // The other office keeps Run.
    expect(dataOf(hook.result.current).offices.items[1]?.actions.runState).toBe('idle');
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'push', path: `/office/${listed.slug}/run` }]);
    });
    expect(failures).toEqual([]);
  });

  it('follows at once on Home', async () => {
    const followed = page([office(1, { following: true }), office(2), office(3)]);
    stub.use([
      listRoute((_cursor, index) => json(200, index === 0 ? THREE : followed)),
      {
        method: 'POST',
        path: `/v1/offices/${office(1).id}/follow`,
        reply: json(200, { following: true }),
      },
    ]);
    const hook = await loaded();
    const answer = holdPosts();

    act(() => {
      dataOf(hook.result.current).offices.items[0]?.actions.onToggleFollow();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items[0]?.actions.following).toBe(true);
    });
    expect(requests('POST', `/v1/offices/${office(1).id}/follow`)).toHaveLength(0);

    answer();
    await waitFor(() => {
      expect(requests('POST', `/v1/offices/${office(1).id}/follow`)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(requests('GET', LIST_PATH)).toHaveLength(2);
    });
    expect(dataOf(hook.result.current).offices.items[0]?.actions.following).toBe(true);
    expect(failures).toEqual([]);
  });

  it('puts a refused follow back', async () => {
    stub.use([
      listRoute(json(200, THREE)),
      {
        method: 'POST',
        path: `/v1/offices/${office(2).id}/follow`,
        reply: apiError(429, 'daily_limit_reached'),
      },
    ]);
    const hook = await loaded();
    const answer = holdPosts();

    act(() => {
      dataOf(hook.result.current).offices.items[1]?.actions.onToggleFollow();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items[1]?.actions.following).toBe(true);
    });
    expect(failures).toEqual([]);

    answer();
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items[1]?.actions.following).toBe(false);
    });
    expect(failures[0]).toMatchObject({ action: 'follow', code: 'daily_limit_reached' });
    expect(requests('POST', `/v1/offices/${office(2).id}/follow`)).toHaveLength(1);
  });

  it('patches the office page too', async () => {
    const listed = office(1);
    const detail: OfficeDetail = { ...fixtureDetail(), id: listed.id, slug: listed.slug };
    const detailKey = getGetOfficeQueryKey(listed.slug);
    queryClient.get().setQueryData(detailKey, detail);
    stub.use([
      listRoute(json(200, page([listed]))),
      {
        method: 'POST',
        path: `/v1/offices/${listed.id}/bookmark`,
        reply: json(200, { bookmarked: true }),
      },
    ]);
    const hook = await loaded();
    holdPosts();

    act(() => {
      dataOf(hook.result.current).offices.items[0]?.actions.onToggleBookmark();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items[0]?.actions.bookmarked).toBe(true);
    });
    const patched = queryClient.get().getQueryData<OfficeDetail>(detailKey);
    expect(patched?.viewer.bookmarked).toBe(true);
    expect(patched?.viewer.following).toBe(false);
    expect(patched?.title).toBe(detail.title);
  });

  it('leaves other pages untouched', async () => {
    stub.use([
      listRoute((cursor) =>
        json(
          200,
          cursor === undefined ? page([office(1), office(2)], 'c2') : page([office(3), office(4)]),
        ),
      ),
      {
        method: 'POST',
        path: `/v1/offices/${office(1).id}/follow`,
        reply: json(200, { following: true }),
      },
    ]);
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).offices.onEndReached();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items).toHaveLength(4);
    });
    const before = cachedList();
    holdPosts();

    act(() => {
      dataOf(hook.result.current).offices.items[0]?.actions.onToggleFollow();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).offices.items[0]?.actions.following).toBe(true);
    });

    const after = cachedList();
    expect(after).not.toBe(before);
    expect(after?.pages[0]).not.toBe(before?.pages[0]);
    expect(after?.pages[1]).toBe(before?.pages[1]);
    // The office left alone on the patched page is the same object too.
    expect(after?.pages[0]?.items[1]).toBe(before?.pages[0]?.items[1]);
  });
});
