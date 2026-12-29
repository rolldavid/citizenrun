import { mercatorBoundsToLngLat } from '@citizenrun/shared';
import type {
  ExploreItemPage,
  MapPlace,
  OfficeListPage,
  OfficeSummary,
  PersonSummary,
  SearchResult,
  ZipPlace,
} from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetDailyLimit } from '@/lib/daily-limit';
import { resetPendingAction, takePendingAction } from '@/lib/pending-action';
import {
  resetSessionPresence,
  setSessionCheckFailed,
  setSessionPresence,
} from '@/lib/session-state';
import { resetSignUpRequest, setSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { resetVisitorNear } from '@/lib/visitor-near';
import { clearVisitorZip, setVisitorZip } from '@/lib/visitor-zip';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubRoute } from '@/test/api-stub';
import { locationFake } from '@/test/platform/location';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  FIXTURE_COVERAGE_ONE,
  FIXTURE_ISSUES,
  FIXTURE_MAP_META,
  FIXTURE_OFFICE_TYPES,
} from '../map/__fixtures__/office-map.fixtures';

import { FIXTURE_EXPLORE_OFFICES } from './__fixtures__/explore-offices';
import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type { ExploreReadyData } from './explore.types';
import { clearFirstOpenSession } from './first-open-session';
import { useExploreViewModel } from './use-explore-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

// SCR-explore for a visitor with no account (D-1088).

const ZIP = '00034';
const [TREASURER, WARD_3] = FIXTURE_EXPLORE_OFFICES as [
  OfficeSummary,
  OfficeSummary,
  ...OfficeSummary[],
];

const LEE: PersonSummary = {
  id: '01890000-0000-7000-8000-000000001901',
  slug: 'fixture-candidate-lee',
  name: 'Fixture Candidate Lee',
  party: null,
  partyLabel: {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

const PLACE: ZipPlace = {
  state: 'ZZ',
  placeName: 'Fixture City',
  districts: [
    {
      district: {
        id: '01890000-0000-7000-8000-000000000501',
        tileId: 501,
        name: 'Fixture City',
        level: 'local',
        geometryQuality: 'exact',
      },
      approximate: false,
      outline: null,
      labelPoint: [-80, 35.5],
    },
  ],
  bbox: [-80.1, 35.4, -79.9, 35.6],
  officeCount: 3,
  precision: 'approx',
};

function mixPage(office: OfficeSummary, nextCursor: string | null = null): ExploreItemPage {
  return { items: [{ kind: 'office', office }], nextCursor };
}

const LIST: OfficeListPage = { items: [WARD_3], nextCursor: null, total: 12 };
const SEARCH: SearchResult = {
  searchId: null,
  intent: 'name',
  powers: [],
  items: [
    { kind: 'office', office: WARD_3, via: 'name', powerId: null },
    { kind: 'person', person: LEE, office: null, officeStatus: null },
  ],
};

let stub: ApiStub;

function useRoutes(overrides: Partial<Record<string, StubRoute['reply']>> = {}): void {
  const all: Partial<Record<string, StubRoute['reply']>> = {
    'GET /v1/issues': json(200, { items: FIXTURE_ISSUES, nextCursor: null }),
    'GET /v1/office-types': json(200, { items: FIXTURE_OFFICE_TYPES, nextCursor: null }),
    'GET /v1/map/meta': json(200, FIXTURE_MAP_META),
    'GET /v1/coverage': json(200, FIXTURE_COVERAGE_ONE),
    'GET /v1/explore': json(200, mixPage(TREASURER)),
    'POST /v1/explore/query': json(200, mixPage(WARD_3)),
    'GET /v1/offices': json(200, LIST),
    'POST /v1/offices/query': json(200, LIST),
    'GET /v1/search': json(200, SEARCH),
    'POST /v1/geo/zip': json(200, PLACE),
    ...overrides,
  };
  stub.use(
    Object.entries(all).flatMap(([name, reply]) => {
      if (reply === undefined) return [];
      const [method, path] = name.split(' ') as [StubRoute['method'], string];
      return [{ method, path, reply }];
    }),
  );
}

function requests(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  useRoutes();
  clearFirstOpenSession();
  setSessionPresence('absent');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  clearVisitorZip();
  resetVisitorNear();
  locationFake.reset();
  takePendingAction();
  resetPendingAction();
  resetSignUpRequest();
  resetDailyLimit();
  resetSessionPresence();
  resetRouterMock();
  resetNavigationState();
});

async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function until(check: () => boolean): Promise<void> {
  for (let step = 0; step < 100; step += 1) {
    if (check()) return;
    await tick(5);
  }
  throw new Error('the condition never held');
}

function mount(view: 'map' | null = null, office: string | null = null) {
  const mapRef = { current: null };
  return renderHookWithClient(() => useExploreViewModel({ office, view, mapRef }), {
    initialProps: undefined,
  });
}

type Hook = ReturnType<typeof mount>;

function dataOf(hook: Hook): ExploreReadyData {
  const vm = hook.result.current;
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

function visitorOf(hook: Hook) {
  const { visitor } = dataOf(hook);
  if (visitor === null) throw new Error('expected a visitor');
  return visitor;
}

async function loaded(view: 'map' | null = null, office: string | null = null): Promise<Hook> {
  const hook = mount(view, office);
  await until(() => hook.result.current.status === 'ready');
  return hook;
}

function officeIds(hook: Hook): string[] {
  return dataOf(hook).grid.items.flatMap((cell) =>
    cell.kind === 'office' ? [cell.office.office.id] : [],
  );
}

describe('Explore for a visitor', () => {
  it('waits to know who is here, and opens for a visitor where nobody can say', async () => {
    resetSessionPresence();
    const hook = mount();
    await tick(1000);
    expect(hook.result.current.status).toBe('loading');
    expect(requests('GET', '/v1/explore')).toEqual([]);
    act(() => {
      setSessionCheckFailed(true);
    });
    await until(() => hook.result.current.status === 'ready');
    expect(officeIds(hook)).toEqual([TREASURER.id]);
    expect(visitorOf(hook).signUpHref).toBe('/sign-in?next=%2Fexplore');
  });

  it('shows the nation and asks nothing that needs a session', async () => {
    const hook = await loaded('map');
    await until(() => dataOf(hook).map.props !== null);
    expect(officeIds(hook)).toEqual([TREASURER.id]);
    expect(dataOf(hook).map.props?.filter.level).toBeNull();
    expect(visitorOf(hook).zip).toMatchObject({ status: 'none', place: null });
    expect(dataOf(hook).hasLocation).toBe(false);
    expect(visitorOf(hook).signUpHref).toBe('/sign-in?next=%2Fexplore');
    expect(stub.requests.filter((request) => request.path.startsWith('/v1/me'))).toEqual([]);
  });

  it('a press on a card asks for an account and comes back to Explore', async () => {
    const hook = await loaded();
    const cell = dataOf(hook).grid.items[0];
    if (cell?.kind !== 'office') throw new Error('expected an office');
    act(() => {
      cell.office.actions.onToggleBookmark();
    });
    // The prompt asks in place: the screen stays, and the prompt shows the office that was pressed.
    expect(routerCalls).toEqual([]);
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'bookmark_office', officeId: TREASURER.id, slug: TREASURER.slug },
      back: { from: 'explore', office: null },
      subject: { kind: 'office', title: TREASURER.title },
    });
    act(() => {
      setSignUpRequest(null);
      cell.office.actions.onRun();
    });
    expect(signUpRequest()?.action.kind).toBe('run');
    expect(stub.requests.filter((request) => request.path.includes('/bookmark'))).toEqual([]);
  });

  it('on a district, sign-up and a press come back to that district', async () => {
    const district = `/sign-in?next=${encodeURIComponent(`/explore?view=map&office=${WARD_3.slug}`)}`;
    const hook = await loaded('map', WARD_3.slug);
    expect(visitorOf(hook).signUpHref).toBe(district);
    const cell = dataOf(hook).grid.items[0];
    if (cell?.kind !== 'office') throw new Error('expected an office');
    act(() => {
      cell.office.actions.onToggleFollow();
    });
    expect(routerCalls).toEqual([]);
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'follow_office' },
      back: { from: 'explore', office: WARD_3.slug },
    });
  });

  it('a press on a county lists its offices by level, and their buttons ask for an account', async () => {
    const county = '01890000-0000-7000-8000-000000000502';
    useRoutes({
      [`GET /v1/map/places/${county}`]: json(200, {
        district: {
          id: county,
          tileId: 502,
          name: 'Fixture County',
          level: 'county',
          geometryQuality: 'exact',
        },
        kind: 'county',
        state: 'ZZ',
        complete: true,
        total: 1,
        groups: [{ level: 'county', count: 1, approximate: 0, types: [] }],
      } satisfies MapPlace),
      'GET /v1/offices': json(200, { ...LIST, items: [TREASURER], total: 1 }),
    });
    const hook = await loaded('map');
    await until(() => dataOf(hook).map.props !== null);
    act(() => {
      dataOf(hook).map.props?.onSelectionChange(
        {
          kind: 'district',
          districtId: county,
          tileId: 502,
          level: 'county',
          districtKind: 'county',
          name: 'Fixture County',
          officeCount: 1,
          outline: null,
        },
        'press',
      );
    });
    const rows = () => dataOf(hook).map.sheet?.byLevel?.groups[0]?.offices ?? [];
    await until(() => rows().length > 0);
    expect(dataOf(hook).map.sheet?.byLevel).toMatchObject({ status: 'ready', total: 1 });
    expect(requests('GET', '/v1/offices').at(-1)?.query).toMatchObject({
      place: county,
      level: 'county',
      // Three rows are shown: one press spends no more of the day than those and one.
      limit: '4',
    });
    expect(stub.requests.filter((request) => request.path.startsWith('/v1/me'))).toEqual([]);
    act(() => {
      rows()[0]?.actions.onRun();
    });
    expect(routerCalls).toEqual([]);
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'run', officeId: TREASURER.id },
      subject: { kind: 'office', title: TREASURER.title },
    });
  });

  it('reads the grid once the session is known to be absent, not before', async () => {
    resetSessionPresence();
    const hook = mount();
    await tick(50);
    expect(hook.result.current.status).toBe('loading');
    expect(requests('GET', '/v1/explore')).toEqual([]);
    act(() => {
      setSessionPresence('absent');
    });
    await until(() => hook.result.current.status === 'ready');
    expect(officeIds(hook)).toEqual([TREASURER.id]);
  });

  it('a ZIP code in the search field moves the grid and the map, and is in no address and no key', async () => {
    const hook = await loaded('map');
    act(() => {
      dataOf(hook).search.onQueryChange('000');
    });
    await tick(1000);
    act(() => {
      dataOf(hook).search.onQueryChange(ZIP);
    });
    await until(() => stub.requests.some((request) => request.path === '/v1/explore/query'));
    await until(() => visitorOf(hook).zip.status === 'ready' && officeIds(hook)[0] === WARD_3.id);
    expect(visitorOf(hook).zip.place).toEqual(PLACE);
    expect(dataOf(hook).hasLocation).toBe(true);
    expect(requests('POST', '/v1/geo/zip').map((request) => request.body)).toEqual([{ zip: ZIP }]);
    expect(requests('POST', '/v1/explore/query')[0]?.body).toEqual({
      zip: ZIP,
      allIssues: true,
    });
    expect(dataOf(hook).map.props?.filter.level).toBeNull();
    expect(dataOf(hook).map.props?.cameraRequest).toMatchObject({
      kind: 'bounds',
      bounds: PLACE.bbox,
    });
    // Neither the code nor its start was searched for, and no place was suggested.
    expect(requests('GET', '/v1/search')).toEqual([]);
    expect(requests('POST', '/v1/geo/autocomplete')).toEqual([]);
    for (const request of stub.requests) {
      expect(`${request.path}${JSON.stringify(request.query)}`).not.toContain(ZIP);
    }
    const keys = queryClient
      .get()
      .getQueryCache()
      .getAll()
      .map((query) => query.queryHash);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join(' ')).not.toContain(ZIP);
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });

  it('near me shows the offices of the nearest ZIP code, in the grid and on the map', async () => {
    useRoutes({ 'POST /v1/geo/near': json(200, { zip: ZIP }) });
    locationFake.scriptPosition({
      kind: 'position',
      lat: 35.784321,
      lng: -78.641234,
      precision: 'exact',
    });
    const hook = await loaded();
    act(() => {
      visitorOf(hook).near.onPress();
    });
    expect(visitorOf(hook).near.isBusy).toBe(true);
    await until(() => visitorOf(hook).zip.status === 'ready' && officeIds(hook)[0] === WARD_3.id);
    expect(visitorOf(hook)).toMatchObject({ near: { isBusy: false }, zip: { code: ZIP } });
    expect(requests('POST', '/v1/geo/near').map((request) => request.body)).toEqual([
      { lat: 35.78, lng: -78.64 },
    ]);
    for (const request of stub.requests) {
      expect(`${request.path}${JSON.stringify(request.query)}`).not.toMatch(/35\.7|78\.6/);
    }
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });

  it('near me refused leaves the whole country and says why', async () => {
    locationFake.scriptPermission('blocked');
    const hook = await loaded();
    act(() => {
      visitorOf(hook).near.onPress();
    });
    await until(() => dataOf(hook).map.nearMe.failure === 'blocked');
    expect(officeIds(hook)).toEqual([TREASURER.id]);
    expect(requests('POST', '/v1/geo/near')).toEqual([]);
  });

  it('the grid starts from its top with each new choice and each answered ZIP code', async () => {
    const hook = await loaded();
    const run = (): number => dataOf(hook).grid.run;
    const first = run();
    act(() => {
      dataOf(hook).onSelectSort('opportunity');
    });
    expect(run()).toBe(first);
    act(() => {
      dataOf(hook).onSelectSort('ease');
    });
    expect(run()).toBe(first + 1);
    act(() => {
      dataOf(hook).onApplyFilters({ ...dataOf(hook).filters, level: 'state' });
    });
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    expect(run()).toBe(first + 3);
    // More of the same list is no new choice.
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await tick(50);
    expect(run()).toBe(first + 3);
    // A code no one knows is answered above the first tile, so the grid shows its top for it too.
    useRoutes({
      'POST /v1/geo/zip': json(422, {
        error: { code: 'location_not_found', message: '', fields: {} },
      }),
    });
    act(() => {
      dataOf(hook).search.onQueryChange('00000');
    });
    await until(() => !['none', 'looking'].includes(visitorOf(hook).zip.status));
    expect(run()).toBe(first + 4);
  });

  it('the map moves to the exact local district of a ZIP code, not to all it lies in', async () => {
    const [local] = PLACE.districts;
    if (local === undefined) throw new Error('the place has no district');
    const bbox: [number, number, number, number] = [-8_905_559, 4_226_661, -8_894_427, 4_240_335];
    const place: ZipPlace = {
      ...PLACE,
      bbox: [-84.4, 33.8, -75.4, 36.6],
      districts: [{ ...local, outline: { svg: 'M 0 0 L 1000 0 L 1000 1000 Z', bbox } }],
    };
    useRoutes({ 'POST /v1/geo/zip': json(200, place) });
    const hook = await loaded('map');
    act(() => {
      dataOf(hook).search.onQueryChange(ZIP);
    });
    await until(() => dataOf(hook).map.props?.cameraRequest != null);
    const request = dataOf(hook).map.props?.cameraRequest;
    expect(request).toMatchObject({ kind: 'bounds', bounds: mercatorBoundsToLngLat(bbox) });
  });

  it('a ZIP code kept from before opens Explore on it, and clearing it shows the nation', async () => {
    setVisitorZip(ZIP);
    const hook = await loaded();
    expect(officeIds(hook)).toEqual([WARD_3.id]);
    expect(requests('GET', '/v1/explore')).toEqual([]);
    act(() => {
      visitorOf(hook).zip.onClear();
    });
    await until(() => officeIds(hook)[0] === TREASURER.id);
    expect(visitorOf(hook).zip.status).toBe('none');
  });

  it('a code we do not hold leaves the nation, and a failed request can be tried again', async () => {
    useRoutes({
      'POST /v1/geo/zip': apiError(400, 'invalid_request', { fields: { zip: 'invalid_value' } }),
    });
    const hook = await loaded();
    act(() => {
      expect(visitorOf(hook).zip.onSubmit('Fixture City')).toBe(false);
    });
    act(() => {
      expect(visitorOf(hook).zip.onSubmit(ZIP)).toBe(true);
    });
    await until(() => visitorOf(hook).zip.status === 'unknown');
    await until(() => officeIds(hook)[0] === TREASURER.id);
    expect(requests('POST', '/v1/explore/query')).toEqual([]);

    useRoutes({ 'POST /v1/geo/zip': { kind: 'network_error' } });
    act(() => {
      visitorOf(hook).zip.onSubmit('00035');
    });
    await until(() => visitorOf(hook).zip.status === 'failed');
    useRoutes();
    act(() => {
      visitorOf(hook).zip.onSubmit('00035');
    });
    await until(() => visitorOf(hook).zip.status === 'ready');
  });

  it('filters and their count go with the ZIP code; without one a home scope is the nation', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).onApplyFilters({ ...DEFAULT_EXPLORE_FILTERS, scope: 'mine', sort: 'pay' });
    });
    await until(() => requests('GET', '/v1/offices').length > 0);
    expect(requests('GET', '/v1/offices')[0]?.query).toEqual({ sort: 'pay', limit: '20' });
    expect(dataOf(hook).filters.scope).toBeNull();
    act(() => {
      visitorOf(hook).zip.onSubmit(ZIP);
    });
    await until(() => requests('POST', '/v1/offices/query').length > 0);
    expect(requests('POST', '/v1/offices/query')[0]?.body).toEqual({
      scope: 'mine',
      sort: 'pay',
      limit: 20,
      zip: ZIP,
    });
    act(() => {
      dataOf(hook).onOpenFilters();
    });
    await until(() => dataOf(hook).pendingTotal === 12);
    expect(requests('POST', '/v1/offices/query').at(-1)?.body).toMatchObject({
      limit: 1,
      zip: ZIP,
    });
  });

  it('search finds offices and people; following a person asks for an account', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('fixture');
    });
    await tick(400);
    await until(() => dataOf(hook).search.status === 'ready');
    const { offices, people, users } = dataOf(hook).search;
    expect(offices).toHaveLength(1);
    expect(users).toEqual([]);
    act(() => {
      people[0]?.onToggleFollow?.();
    });
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'follow_person', personId: LEE.id, slug: LEE.slug },
      subject: { kind: 'person', title: LEE.name },
    });
    act(() => {
      dataOf(hook).search.onOpenOffice(WARD_3.id);
    });
    expect(routerCalls.at(-1)?.path).toBe(`/office/${WARD_3.slug}`);
    expect(stub.requests.filter((request) => request.path.includes('/click'))).toEqual([]);
  });

  it('every order, a level and an issue work with no account and no ZIP code', async () => {
    const hook = await loaded('map');
    await until(() => dataOf(hook).map.props !== null);
    for (const sort of ['ease', 'pay', 'deadline'] as const) {
      act(() => {
        dataOf(hook).onSelectSort(sort);
      });
      await until(() => requests('GET', '/v1/offices').at(-1)?.query.sort === sort);
      expect(dataOf(hook).filters.sort).toBe(sort);
    }
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    await until(() => requests('GET', '/v1/offices').at(-1)?.query.issue === 'climate');
    expect(dataOf(hook).map.props?.filter.issueId).toBe('climate');
    act(() => {
      dataOf(hook).onApplyFilters({ ...dataOf(hook).filters, level: 'state', fitsDayJob: true });
    });
    await until(() => requests('GET', '/v1/offices').at(-1)?.query.level === 'state');
    expect(requests('GET', '/v1/offices').at(-1)?.query).toEqual({
      sort: 'deadline',
      issue: 'climate',
      level: 'state',
      fitsDayJob: 'true',
      limit: '20',
    });
    expect(dataOf(hook).activeFilterCount).toBe(2);
    expect(dataOf(hook).map.props?.filter.level).toBe('state');
    // Nothing was asked of the person for any of it.
    expect(signUpRequest()).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('a new order reads one page, and the next only at the end of the grid', async () => {
    const hook = await loaded();
    useRoutes({ 'GET /v1/offices': json(200, { ...LIST, nextCursor: 'next' }) });
    act(() => {
      dataOf(hook).onSelectSort('ease');
    });
    await until(() => dataOf(hook).grid.status === 'ready' && officeIds(hook)[0] === WARD_3.id);
    await tick(50);
    expect(requests('GET', '/v1/offices').map((request) => request.query)).toEqual([
      { sort: 'ease', limit: '20' },
    ]);
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await until(() => requests('GET', '/v1/offices').length === 2);
    expect(requests('GET', '/v1/offices').at(-1)?.query.cursor).toBe('next');
  });

  it('a ZIP code typed in the search field closes search once it is answered', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onFocusChange(true);
      dataOf(hook).search.onQueryChange(ZIP);
    });
    await until(() => visitorOf(hook).zip.status === 'ready');
    await until(() => !dataOf(hook).search.active);
    expect(visitorOf(hook).zip.code).toBe(ZIP);
    // The offices near it are counted for the heading, and the code goes in the body alone.
    await until(() => dataOf(hook).total === 12);
    expect(requests('POST', '/v1/offices/query').at(-1)?.body).toMatchObject({
      scope: 'mine',
      limit: 1,
      zip: ZIP,
    });
  });

  it('typing the ZIP code already in use closes search too, and asks nothing again', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange(ZIP);
    });
    await until(() => visitorOf(hook).zip.status === 'ready');
    await until(() => !dataOf(hook).search.active);
    act(() => {
      dataOf(hook).search.onFocusChange(true);
      dataOf(hook).search.onQueryChange(ZIP);
    });
    expect(dataOf(hook).search.active).toBe(true);
    await until(() => !dataOf(hook).search.active);
    expect(visitorOf(hook).zip).toMatchObject({ status: 'ready', code: ZIP });
    expect(requests('POST', '/v1/geo/zip')).toHaveLength(1);
  });

  it.each(['rate_limited', 'daily_limit_reached'] as const)(
    'keeps what was read after %s, and says which limit it was',
    async (code) => {
      useRoutes({
        'GET /v1/explore': (_request, index) =>
          index === 0 ? json(200, mixPage(TREASURER, 'next')) : apiError(429, code),
      });
      const hook = await loaded();
      act(() => {
        dataOf(hook).grid.onEndReached();
      });
      await until(() => dataOf(hook).grid.errorCode !== null);
      expect(dataOf(hook).grid.errorCode).toBe(code);
      expect(officeIds(hook)).toEqual([TREASURER.id]);
    },
  );

  it('tells the end of the list from the most a visitor reads', async () => {
    useRoutes({
      'GET /v1/explore': (_request, index) =>
        json(
          200,
          mixPage(
            // Another office on each page.
            { ...TREASURER, id: TREASURER.id.slice(0, -2) + String(index + 10) },
            index < 19 ? `c${String(index)}` : null,
          ),
        ),
    });
    const hook = await loaded();
    expect(visitorOf(hook).reachedLimit).toBe(false);
    for (let page = 1; page < 20; page += 1) {
      act(() => {
        dataOf(hook).grid.onEndReached();
      });
      await until(() => requests('GET', '/v1/explore').length === page + 1);
      await tick(5);
    }
    await until(() => dataOf(hook).grid.status === 'end');
    expect(visitorOf(hook).reachedLimit).toBe(true);
  });
});
