import { mercatorBoundsToLngLat } from '@citizenrun/shared';
import type {
  ExploreItemPage,
  GeoSuggestion,
  MapPlace,
  Me,
  OfficeListPage,
  OfficeSummary,
  PersonSummary,
  SearchResult,
  ViewerDistrict,
} from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import {
  markNavigationReady,
  requestSearchFocus,
  resetNavigationState,
  takeSearchFocusRequest,
} from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { FIXTURE_BELL_ID, fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { location } from '@/platform/location';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { locationFake } from '@/test/platform/location';
import { mapFake } from '@/test/platform/map';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerModule, routerCalls, setScreenFocused } from '@/test/router-mock';

import {
  FIXTURE_COVERAGE_ONE,
  FIXTURE_ISSUES,
  FIXTURE_MAP_META,
  FIXTURE_OFFICE_TYPES,
} from '../map/__fixtures__/office-map.fixtures';
import type { MapSelection, MapViewport, OfficeMapHandle } from '../map/office-map.types';

import { FIXTURE_EXPLORE_OFFICES } from './__fixtures__/explore-offices';
import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type {
  ExploreSearch,
  ExploreCell,
  ExploreMapSheet,
  ExplorePlaceGroup,
  ExploreReadyData,
  ExploreViewModel,
} from './explore.types';
import { clearFirstOpenSession } from './first-open-session';
import { useExploreViewModel } from './use-explore-view-model';
import type { UseExploreViewModelInput } from './use-explore-view-model';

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

const [TREASURER, WARD_3, SCHOOL, WATER, COMMISSION] = FIXTURE_EXPLORE_OFFICES as [
  OfficeSummary,
  OfficeSummary,
  OfficeSummary,
  OfficeSummary,
  OfficeSummary,
  ...OfficeSummary[],
];

const VIEWER_ISSUES: Me['issues'] = [
  { issueId: 'schools', starred: true },
  { issueId: 'transit', starred: false },
];

const WITH_PLACE: Me['location'] = {
  isSet: true,
  precision: 'exact',
  districtCount: 1,
  bbox: null,
  placeName: 'Fixture City',
  officeCount: 3,
  needsConfirmation: false,
};

const OUTLINE_BBOX: [number, number, number, number] = [
  -8_910_000, 4_225_000, -8_890_000, 4_245_000,
];
const HOME = mercatorBoundsToLngLat(OUTLINE_BBOX);

const LOCAL_DISTRICT: ViewerDistrict = {
  district: {
    id: '01890000-0000-7000-8000-000000000501',
    tileId: 501,
    name: 'Fixture City',
    level: 'local',
    geometryQuality: 'exact',
  },
  approximate: false,
  outline: { svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z', bbox: OUTLINE_BBOX },
  labelPoint: [-80, 35.5],
};

const MIX_PAGE: ExploreItemPage = {
  items: [TREASURER, WARD_3, SCHOOL].map((office) => ({ kind: 'office', office })),
  nextCursor: null,
};

/** A county pressed on the map, and its offices counted by level. */
const COUNTY_SELECTION: MapSelection = {
  kind: 'district',
  districtId: 'd-fixture-county',
  tileId: 9,
  level: 'county',
  districtKind: 'county',
  name: 'Fixture County',
  officeCount: 5,
  outline: null,
};
const COUNTY_PLACE: MapPlace = {
  district: {
    id: 'd-fixture-county',
    tileId: 9,
    name: 'Fixture County',
    level: 'county',
    geometryQuality: 'exact',
  },
  kind: 'county',
  state: 'ZZ',
  complete: true,
  total: 0,
  groups: [],
};

function officePage(items: OfficeSummary[], total: number | null): OfficeListPage {
  return { items, nextCursor: null, total };
}

const RALEIGH: GeoSuggestion = {
  label: 'Fixture Town, ZZ',
  lat: 35.78,
  lng: -78.64,
  precision: 'approx',
  kind: 'city',
};

type Routes = Partial<Record<string, StubRoute['reply']>>;

function baseRoutes(): Record<string, StubRoute['reply']> {
  return {
    'GET /v1/issues': json(200, { items: FIXTURE_ISSUES, nextCursor: null }),
    'GET /v1/office-types': json(200, { items: FIXTURE_OFFICE_TYPES, nextCursor: null }),
    'GET /v1/map/meta': json(200, FIXTURE_MAP_META),
    'GET /v1/coverage': json(200, FIXTURE_COVERAGE_ONE),
    'GET /v1/me/districts': json(200, { districts: [LOCAL_DISTRICT] }),
    'GET /v1/explore': json(200, MIX_PAGE),
    'GET /v1/offices': json(200, officePage([TREASURER, COMMISSION], 38)),
    'GET /v1/search': json(200, searchResult(null)),
    'POST /v1/geo/autocomplete': json(200, {
      items: [RALEIGH],
      nextCursor: null,
      attribution: null,
    }),
    'POST /v1/search/s1/click': { kind: 'empty', status: 204 },
  };
}

function searchResult(searchId: string | null): SearchResult {
  return {
    searchId,
    intent: 'name',
    powers: [],
    items: [
      { kind: 'office', office: WARD_3, via: 'name', powerId: null },
      { kind: 'person', person: LEE, office: null, officeStatus: null },
      { kind: 'future', office: SCHOOL } as unknown as SearchResult['items'][number],
    ],
  };
}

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
  claimed: true,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

/** The office id of an office cell, the candidacy id of a candidate cell. */
function idOf(cell: ExploreCell): string {
  switch (cell.kind) {
    case 'office':
      return cell.office.office.id;
    case 'candidate':
      return cell.candidacy.id;
  }
}

let stub: ApiStub;

function useRoutes(overrides: Routes = {}): void {
  const all = { ...baseRoutes(), ...overrides };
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

const selectNeighbor = vi.fn((_direction: 'next' | 'previous') => true);
const clearSelection = vi.fn();
const handle: OfficeMapHandle = {
  selectNeighbor,
  clearSelection,
  flyToBounds: vi.fn(),
  flyToPoint: vi.fn(),
  jumpToRegion: vi.fn(),
  getViewport: vi.fn(() => Promise.resolve(null)),
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  useRoutes();
  clearFirstOpenSession();
  // The grid is read once the session is known.
  setSessionPresence('present');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetSessionPresence();
  resetRouterMock();
  resetNavigationState();
});

/** Moves the fake clock and lets every answer and render that follows settle. */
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

function mount(
  options: {
    me?: Me | null;
    office?: string | null;
    view?: 'map' | null;
    onRender?: (vm: ExploreViewModel) => void;
  } = {},
) {
  const me = options.me === undefined ? fixtureMe({ issues: VIEWER_ISSUES }) : options.me;
  if (me !== null) writeMeToCache(queryClient.get(), me);
  const mapRef = { current: handle };
  return renderHookWithClient(
    (props: UseExploreViewModelInput) => {
      const vm = useExploreViewModel(props);
      options.onRender?.(vm);
      return vm;
    },
    { initialProps: { office: options.office ?? null, view: options.view ?? null, mapRef } },
  );
}

type Hook = ReturnType<typeof mount>;

function dataOf(hook: Hook): ExploreReadyData {
  const vm = hook.result.current;
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

function propsOf(hook: Hook) {
  const props = dataOf(hook).map.props;
  if (props === null) throw new Error('the map has no props yet');
  return props;
}

async function loaded(options: Parameters<typeof mount>[0] = {}): Promise<Hook> {
  const hook = mount(options);
  await until(() => hook.result.current.status === 'ready');
  return hook;
}

async function withMap(options: Parameters<typeof mount>[0] = {}): Promise<Hook> {
  const hook = await loaded(options);
  await until(() => dataOf(hook).map.props !== null);
  return hook;
}

describe('useExploreViewModel', () => {
  it('starts on the mixed grid', async () => {
    const hook = await loaded();
    const data = dataOf(hook);
    expect(requests('GET', '/v1/explore').map((request) => request.query)).toEqual([
      { allIssues: 'true' },
    ]);
    expect(requests('GET', '/v1/offices')).toEqual([]);
    expect(data.grid.source).toBe('mix');
    expect(data.total).toBeNull();
    expect(data.grid.status).toBe('end');
    expect(data.grid.items.map(idOf)).toEqual([TREASURER.id, WARD_3.id, SCHOOL.id]);
    const first = data.grid.items[0];
    expect(first?.kind === 'office' ? first.office.actions.runState : null).toBe('idle');
    expect(data.viewerIssueIds).toEqual(['schools', 'transit']);
    expect(data.activeFilterCount).toBe(0);
    expect(data.mode).toBe('grid');
    expect(data.hasLocation).toBe(false);
    expect(data.setLocationHref).toBe('/settings/location');
  });

  it('narrows neither the list nor the map to what the viewer likes', async () => {
    const hook = await withMap();
    expect(dataOf(hook).viewerIssueIds).toHaveLength(2);
    expect(propsOf(hook).filter.issueId).toBeNull();
    expect(propsOf(hook).impactFilterSet).toBe(false);
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    await until(() => propsOf(hook).filter.issueId === 'climate');
    // A topic narrows the list and the map alike.
    expect(requests('GET', '/v1/explore').at(-1)?.query).toEqual({ issue: 'climate' });
  });

  it('a chip narrows the mixed grid', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    await until(() => requests('GET', '/v1/explore').length === 2);
    expect(requests('GET', '/v1/explore')[1]?.query).toEqual({ issue: 'climate' });
    await until(() => hook.result.current.status === 'ready');
    expect(dataOf(hook).selectedIssueId).toBe('climate');
    expect(dataOf(hook).grid.source).toBe('mix');
  });

  it('a chip loads in the grid and leaves the screen and its map drawn', async () => {
    useRoutes({
      'GET /v1/explore': (request): StubReply =>
        request.query.issue === 'climate' ? { kind: 'hang' } : json(200, MIX_PAGE),
    });
    const statuses: string[] = [];
    const hook = await withMap({
      view: 'map',
      onRender: (vm) => {
        statuses.push(vm.status);
      },
    });
    const surface = propsOf(hook);
    statuses.length = 0;
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    await until(() => requests('GET', '/v1/explore').length === 2);
    await tick(10);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((status) => status === 'ready')).toBe(true);
    const data = dataOf(hook);
    expect(data.selectedIssueId).toBe('climate');
    expect(data.mode).toBe('map');
    expect(data.grid.status).toBe('loading');
    expect(data.grid.items).toEqual([]);
    expect(hook.result.current).toMatchObject({ status: 'ready', refreshing: false });
    // The same map is drawn, narrowed to the new issue.
    expect(surface.filter.issueId).toBeNull();
    expect(propsOf(hook).filter.issueId).toBe('climate');
  });

  it('a grid that fails after a chip retries in the results', async () => {
    let failing = true;
    useRoutes({
      'GET /v1/explore': (request): StubReply =>
        request.query.issue === 'climate' && failing
          ? apiError(500, 'internal')
          : json(200, MIX_PAGE),
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    await until(() => dataOf(hook).grid.status === 'moreFailed');
    expect(hook.result.current.status).toBe('ready');
    expect(dataOf(hook).grid.items).toEqual([]);
    failing = false;
    act(() => {
      dataOf(hook).grid.onRetryMore();
    });
    await until(() => dataOf(hook).grid.status === 'end');
    expect(dataOf(hook).grid.items.map(idOf)).toEqual([TREASURER.id, WARD_3.id, SCHOOL.id]);
    expect(requests('GET', '/v1/explore').map((request) => request.query)).toEqual([
      { allIssues: 'true' },
      { issue: 'climate' },
      { issue: 'climate' },
    ]);
  });

  it('a filter switches to the office list', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).onApplyFilters({
        ...DEFAULT_EXPLORE_FILTERS,
        sort: 'ease',
        minPayCents: 4000000,
      });
    });
    await until(
      () => hook.result.current.status === 'ready' && dataOf(hook).grid.source === 'offices',
    );
    await until(() => dataOf(hook).total !== null);
    expect(requests('GET', '/v1/offices').map((request) => request.query)).toEqual([
      { sort: 'ease', minPay: '4000000', limit: '20' },
    ]);
    expect(dataOf(hook).total).toBe(38);
    // The order is no filter: one filter is in force.
    expect(dataOf(hook).activeFilterCount).toBe(1);
    expect(dataOf(hook).grid.items.map(idOf)).toEqual([TREASURER.id, COMMISSION.id]);
  });

  it('each order of the sort menu orders the office list, and the default one brings the mix back', async () => {
    const hook = await loaded();
    for (const sort of ['pay', 'ease', 'impact', 'deadline'] as const) {
      act(() => {
        dataOf(hook).onSelectSort(sort);
      });
      await until(() => requests('GET', '/v1/offices').at(-1)?.query.sort === sort);
      expect(dataOf(hook).filters.sort).toBe(sort);
      expect(dataOf(hook).grid.source).toBe('offices');
      expect(dataOf(hook).activeFilterCount).toBe(0);
    }
    act(() => {
      dataOf(hook).onSelectSort('opportunity');
    });
    await until(() => dataOf(hook).grid.source === 'mix');
    // Clearing the filters leaves the order as it is.
    act(() => {
      dataOf(hook).onApplyFilters({
        ...DEFAULT_EXPLORE_FILTERS,
        sort: 'pay',
        minPayCents: 1000000,
      });
    });
    act(() => {
      dataOf(hook).onClearFilters();
    });
    expect(dataOf(hook).filters).toEqual({ ...DEFAULT_EXPLORE_FILTERS, sort: 'pay' });
  });

  it('a level narrows the list and shows that level on the map', async () => {
    const hook = await withMap();
    act(() => {
      dataOf(hook).onApplyFilters({ ...DEFAULT_EXPLORE_FILTERS, level: 'county' });
    });
    await until(() => requests('GET', '/v1/offices').at(-1)?.query.level === 'county');
    expect(dataOf(hook).activeFilterCount).toBe(1);
    expect(propsOf(hook).filter.level).toBe('county');
  });

  it('opens on All, and the buttons of the map and the filters hold one level', async () => {
    const hook = await withMap();
    expect(dataOf(hook).filters.level).toBeNull();
    expect(propsOf(hook).filter.level).toBeNull();
    expect(dataOf(hook).activeFilterCount).toBe(0);
    // A button on the map narrows the list, its counts and the map.
    act(() => {
      propsOf(hook).onLevelChange('state');
    });
    expect(dataOf(hook).filters.level).toBe('state');
    expect(propsOf(hook).filter.level).toBe('state');
    expect(dataOf(hook).activeFilterCount).toBe(1);
    await until(() => requests('GET', '/v1/offices').at(-1)?.query.level === 'state');
    // Another filter leaves it, and it leaves the others.
    act(() => {
      dataOf(hook).onApplyFilters({ ...dataOf(hook).filters, fitsDayJob: true });
    });
    act(() => {
      dataOf(hook).onSelectLevel('special');
    });
    expect(dataOf(hook).filters).toMatchObject({ level: 'special', fitsDayJob: true });
    expect(propsOf(hook).filter).toMatchObject({ level: 'special', fitsDayJob: true });
    expect(dataOf(hook).activeFilterCount).toBe(2);
    // Clearing the filters is All again, on the map too.
    act(() => {
      dataOf(hook).onClearFilters();
    });
    expect(propsOf(hook).filter.level).toBeNull();
    expect(dataOf(hook).activeFilterCount).toBe(0);
  });

  it('counts the offices of the person’s districts for the heading of the mixed grid', async () => {
    useRoutes({ 'GET /v1/offices': json(200, officePage([], 38)) });
    const hook = await loaded({
      me: fixtureMe({ issues: VIEWER_ISSUES, location: WITH_PLACE }),
    });
    await until(() => dataOf(hook).total === 38);
    expect(dataOf(hook).grid.source).toBe('mix');
    expect(requests('GET', '/v1/offices').map((request) => request.query)).toEqual([
      { sort: 'opportunity', scope: 'mine', limit: '1' },
    ]);
  });

  it('candidates alone are read from the mixed grid until pages hold none', async () => {
    useRoutes({
      'GET /v1/explore': (_request, index) =>
        json(200, { ...MIX_PAGE, nextCursor: `c${String(index)}` }),
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).onApplyFilters({
        ...DEFAULT_EXPLORE_FILTERS,
        show: { office: false, candidate: true },
      });
    });
    await until(() => dataOf(hook).grid.status === 'end');
    // Three pages in a row held no candidate: the list ends, and asks for no page after them.
    const asked = requests('GET', '/v1/explore').length;
    expect(asked).toBe(3);
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await tick(50);
    expect(requests('GET', '/v1/explore')).toHaveLength(asked);
    expect(dataOf(hook).grid.items.every((cell) => cell.kind === 'candidate')).toBe(true);
    expect(dataOf(hook).total).toBeNull();
  });

  it('a tile under the pointer marks its district on the map', async () => {
    const hook = await withMap();
    act(() => {
      dataOf(hook).onHoverCell(TREASURER.id);
    });
    expect(propsOf(hook).highlight).toEqual({
      tileId: TREASURER.district.tileId,
      level: TREASURER.district.level,
    });
    act(() => {
      dataOf(hook).onHoverCell(null);
    });
    expect(propsOf(hook).highlight).toBeNull();
  });

  it('a district under the pointer on the map marks its tiles in the list', async () => {
    const hook = await withMap();
    const { tileId, level } = TREASURER.district;
    act(() => {
      propsOf(hook).onHoverDistrict?.({ tileId, level });
    });
    expect(dataOf(hook).markedCells).toContain(TREASURER.id);
    // A district with no tile in the list marks nothing, and so does leaving the map.
    const other = level === 'federal' ? 'state' : 'federal';
    act(() => {
      propsOf(hook).onHoverDistrict?.({ tileId, level: other });
    });
    expect(dataOf(hook).markedCells).toEqual([]);
    act(() => {
      propsOf(hook).onHoverDistrict?.({ tileId, level });
      propsOf(hook).onHoverDistrict?.(null);
    });
    expect(dataOf(hook).markedCells).toEqual([]);
  });

  it('counts pending filters after 300 ms and drops the earlier count', async () => {
    const signals: { maxHours: string | null; signal: AbortSignal | null }[] = [];
    useRoutes({
      'GET /v1/offices': (request) =>
        request.query.maxHours === '10' ? { kind: 'hang' } : json(200, officePage([], 38)),
    });
    const stubbed = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://api.test');
      if (url.searchParams.get('limit') === '1') {
        signals.push({ maxHours: url.searchParams.get('maxHours'), signal: init?.signal ?? null });
      }
      return stubbed(input, init);
    });
    const counts = (): RecordedRequest[] =>
      requests('GET', '/v1/offices').filter((request) => request.query.limit === '1');

    const hook = await loaded();
    act(() => {
      dataOf(hook).onOpenFilters();
    });
    await until(() => dataOf(hook).pendingTotal === 38);
    expect(counts()).toHaveLength(1);
    expect(dataOf(hook).filtersOpen).toBe(true);

    act(() => {
      dataOf(hook).onPendingFiltersChange({ ...DEFAULT_EXPLORE_FILTERS, sort: 'pay' });
    });
    await tick(100);
    act(() => {
      dataOf(hook).onPendingFiltersChange({ ...DEFAULT_EXPLORE_FILTERS, sort: 'impact' });
    });
    await tick(299);
    expect(counts()).toHaveLength(1);
    await tick(1);
    expect(counts()).toHaveLength(2);
    expect(counts()[1]?.query).toEqual({
      sort: 'impact',
      limit: '1',
    });
    expect(dataOf(hook).pendingTotal).toBeNull();
    await until(() => dataOf(hook).pendingTotal === 38);
    // Nothing is applied.
    expect(dataOf(hook).filters).toEqual(DEFAULT_EXPLORE_FILTERS);

    act(() => {
      dataOf(hook).onPendingFiltersChange({ ...DEFAULT_EXPLORE_FILTERS, maxHours: 10 });
    });
    await tick(300);
    expect(counts()).toHaveLength(3);
    expect(dataOf(hook).pendingTotal).toBeNull();
    act(() => {
      dataOf(hook).onPendingFiltersChange({ ...DEFAULT_EXPLORE_FILTERS, maxHours: 20 });
    });
    await tick(300);
    await until(() => dataOf(hook).pendingTotal === 38);
    const hung = signals.find((entry) => entry.maxHours === '10');
    expect(hung?.signal?.aborted).toBe(true);

    act(() => {
      dataOf(hook).onCloseFilters();
    });
    expect(dataOf(hook).pendingTotal).toBeNull();
    expect(dataOf(hook).filtersOpen).toBe(false);
  });

  it('searches 300 ms after the last keystroke from two characters', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('w');
    });
    await tick(1000);
    expect(requests('GET', '/v1/search')).toEqual([]);
    expect(dataOf(hook).search.active).toBe(true);
    expect(dataOf(hook).search.status).toBe('idle');

    for (const text of ['wh', 'who']) {
      await tick(50);
      act(() => {
        dataOf(hook).search.onQueryChange(text);
      });
    }
    await tick(299);
    expect(requests('GET', '/v1/search')).toEqual([]);
    await tick(1);
    expect(requests('GET', '/v1/search').map((request) => request.query)).toEqual([
      { q: 'who', type: 'all' },
    ]);
    await until(() => dataOf(hook).search.status === 'ready');
    // Offices and people are kept; a kind this build does not know is dropped.
    expect(dataOf(hook).search.offices.map((entry) => entry.office.id)).toEqual([WARD_3.id]);
    expect(dataOf(hook).search.people.map((entry) => [entry.person.id, entry.href])).toEqual([
      [LEE.id, '/c/fixture-candidate-lee'],
    ]);
    // Only the search carries the text in its query; the place search carries it in its body.
    const carrying = stub.requests.filter((request) => JSON.stringify(request).includes('who'));
    expect(carrying.map((request) => [request.path, request.query])).toEqual([
      ['/v1/geo/autocomplete', {}],
      ['/v1/search', { q: 'who', type: 'all' }],
    ]);
  });

  it('a search that fails is tried again by itself, and then by the person', async () => {
    useRoutes({ 'GET /v1/search': apiError(503, 'unavailable') });
    const hook = await loaded();
    // The test's client retries nothing; the app's asks again.
    const { queries } = hook.client.getDefaultOptions();
    hook.client.setDefaultOptions({ queries: { ...queries, retry: 1, retryDelay: 1000 } });
    act(() => {
      dataOf(hook).search.onQueryChange('ward');
    });
    await tick(300);
    await until(() => requests('GET', '/v1/search').length === 1);
    // One lost request is not yet a failure.
    expect(dataOf(hook).search.status).toBe('loading');
    await tick(1000);
    await until(() => dataOf(hook).search.status === 'error');
    expect(requests('GET', '/v1/search')).toHaveLength(2);

    useRoutes({ 'GET /v1/search': json(200, searchResult(null)) });
    act(() => {
      dataOf(hook).search.onRetry();
    });
    await until(() => dataOf(hook).search.status === 'ready');
    expect(dataOf(hook).search.offices).toHaveLength(1);
  });

  it('after an empty answer the next question loads, and is not said to have found nothing', async () => {
    const stubbed = globalThis.fetch;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (new URL(input).searchParams.get('q') === 'ward') await gate;
      return stubbed(input, init);
    });
    useRoutes({
      'GET /v1/search': (request) =>
        json(200, { ...searchResult(null), ...(request.query.q === 'ward' ? {} : { items: [] }) }),
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('wa');
    });
    await until(() => dataOf(hook).search.status === 'ready');
    expect(dataOf(hook).search.offices).toEqual([]);
    act(() => {
      dataOf(hook).search.onQueryChange('ward');
    });
    await tick(300);
    expect(dataOf(hook).search.status).toBe('loading');
    release();
    await until(() => dataOf(hook).search.status === 'ready');
    expect(dataOf(hook).search.offices).toHaveLength(1);
  });

  it('says which text its rows answer, and none while a part of the answer is on its way', async () => {
    const stubbed = globalThis.fetch;
    const gates: Partial<Record<'search' | 'places', () => void>> = {};
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const slow =
        url.searchParams.get('q') === 'ward'
          ? 'search'
          : url.pathname === '/v1/geo/autocomplete' &&
              typeof init?.body === 'string' &&
              init.body.includes('ward')
            ? 'places'
            : null;
      if (slow !== null) {
        await new Promise<void>((resolve) => {
          gates[slow] = resolve;
        });
      }
      return stubbed(input, init);
    });
    useRoutes({
      'GET /v1/search': () => json(200, searchResult(null)),
      'POST /v1/geo/autocomplete': () =>
        json(200, { items: [RALEIGH], nextCursor: null, attribution: null }),
    });
    const hook = await loaded();
    const search = (): ExploreSearch => dataOf(hook).search;
    act(() => {
      search().onQueryChange('wa ');
    });
    expect(search().answeredText).toBeNull();
    // Two letters ask for no place, so the offices are the whole answer.
    await until(() => search().status === 'ready');
    expect(search().answeredText).toBe('wa');

    act(() => {
      search().onQueryChange('ward');
    });
    await tick(300);
    // The rows of the text before stay in view and belong to no text that Enter could open.
    expect(search().status).toBe('ready');
    expect(search().offices).toHaveLength(1);
    expect(search().answeredText).toBeNull();
    gates.search?.();
    await tick(50);
    expect(search().status).toBe('ready');
    expect(search().answeredText).toBeNull();
    gates.places?.();
    await until(() => search().answeredText === 'ward');
    expect(search().places).toHaveLength(1);

    // Places that fail leave the offices as the answer.
    vi.stubGlobal('fetch', stubbed);
    useRoutes({
      'GET /v1/search': () => json(200, searchResult(null)),
      'POST /v1/geo/autocomplete': apiError(503, 'unavailable'),
    });
    act(() => {
      search().onQueryChange('wards');
    });
    await tick(300);
    await until(() => search().answeredText === 'wards');
    expect(search().places).toEqual([]);
    expect(search().offices).toHaveLength(1);
  });

  it('waits two seconds for the places, then shows what is there and lets no late place push it', async () => {
    const stubbed = globalThis.fetch;
    const gates: (() => void)[] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.endsWith('/v1/geo/autocomplete')) {
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
      }
      return stubbed(input, init);
    });
    let found = 1;
    useRoutes({
      'GET /v1/search': () =>
        json(200, found === 0 ? { ...searchResult(null), items: [] } : searchResult(null)),
      'POST /v1/geo/autocomplete': () =>
        json(200, { items: [RALEIGH], nextCursor: null, attribution: null }),
    });
    const hook = await loaded();
    const search = (): ExploreSearch => dataOf(hook).search;
    act(() => {
      search().onQueryChange('ward');
    });
    await tick(300);
    await tick(1800);
    expect(search().offices).toHaveLength(1);
    expect(search().answeredText).toBeNull();
    await tick(200);
    expect(search().answeredText).toBe('ward');
    expect(search().places).toEqual([]);
    gates.shift()?.();
    await tick(50);
    expect(search().places).toEqual([]);
    expect(search().offices).toHaveLength(1);

    // Where nothing was found there is nothing to push, and a late place is the whole answer.
    found = 0;
    act(() => {
      search().onQueryChange('raleigh');
    });
    await tick(300);
    await tick(2000);
    expect(search().answeredText).toBe('raleigh');
    expect(search().offices).toEqual([]);
    gates.shift()?.();
    await until(() => search().places.length === 1);
  });

  it('counts the wait for the places from the answer of the search', async () => {
    const stubbed = globalThis.fetch;
    let slow = { search: 0, places: 0 };
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const wait = input.endsWith('/v1/geo/autocomplete')
        ? slow.places
        : input.includes('/v1/search')
          ? slow.search
          : 0;
      if (wait > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, wait);
        });
      }
      return stubbed(input, init);
    });
    useRoutes({
      'GET /v1/search': () => json(200, searchResult(null)),
      'POST /v1/geo/autocomplete': () =>
        json(200, { items: [RALEIGH], nextCursor: null, attribution: null }),
    });
    const hook = await loaded();
    const search = (): ExploreSearch => dataOf(hook).search;
    for (const [text, times, places] of [
      // On a slow line both come late, and the places right behind the offices are kept.
      ['ward', { search: 2500, places: 2600 }, 1],
      ['wards', { search: 3500, places: 3600 }, 1],
      // The offices are there at once, and stand before the places come.
      ['ward b', { search: 0, places: 2100 }, 0],
    ] as const) {
      slow = times;
      act(() => {
        search().onQueryChange(text);
      });
      // In small steps: what a step brings is drawn at its end, and the wait begins there.
      for (let gone = 0; gone < 350 + Math.max(times.search, times.places); gone += 10) {
        await tick(10);
      }
      expect(search().answeredText, text).toBe(text);
      expect(search().offices, text).toHaveLength(1);
      expect(search().places, text).toHaveLength(places);
      await tick(3000);
      expect(search().places, text).toHaveLength(places);
    }
  });

  it('waits for the places no longer when the text is changed as the wait ends and put back', async () => {
    const stubbed = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      // The places never answer.
      if (input.endsWith('/v1/geo/autocomplete')) await new Promise<void>(() => undefined);
      return stubbed(input, init);
    });
    useRoutes({ 'GET /v1/search': () => json(200, searchResult(null)) });
    const hook = await loaded();
    const search = (): ExploreSearch => dataOf(hook).search;
    const type = (text: string): void => {
      act(() => {
        search().onQueryChange(text);
      });
    };
    type('ward');
    let waited = 0;
    while (search().offices.length === 0 && waited < 1000) {
      await tick(10);
      waited += 10;
    }
    expect(search().offices).toHaveLength(1);
    expect(search().answeredText).toBeNull();
    // Another text stands in the field while the 2 s end, and is gone before it is searched for.
    for (let gone = 0; gone < 1900; gone += 10) await tick(10);
    type('wards');
    for (let gone = 0; gone < 200; gone += 10) await tick(10);
    type('ward');
    expect(search().answeredText).toBeNull();
    for (let gone = 0; gone < 2100; gone += 10) await tick(10);
    expect(search().answeredText).toBe('ward');
    expect(search().places).toEqual([]);
  });

  it('asks for places from three characters after 250 ms', async () => {
    const stubbed = globalThis.fetch;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let posts = 0;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST' && input.endsWith('/v1/geo/autocomplete')) {
        posts += 1;
        if (posts === 1) await gate;
      }
      return stubbed(input, init);
    });
    useRoutes({
      'POST /v1/geo/autocomplete': (request) => {
        const { q } = request.body as { q: string };
        const label = q === 'Fix' ? 'Older answer, ZZ' : 'Fixture Town, ZZ';
        return json(200, { items: [{ ...RALEIGH, label }], nextCursor: null, attribution: null });
      },
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('Fi');
    });
    await tick(500);
    expect(posts).toBe(0);
    act(() => {
      dataOf(hook).search.onQueryChange('Fix');
    });
    await tick(249);
    expect(posts).toBe(0);
    await tick(1);
    expect(posts).toBe(1);

    act(() => {
      dataOf(hook).search.onQueryChange('Fixt');
    });
    await tick(250);
    await until(() => dataOf(hook).search.places.length === 1);
    expect(dataOf(hook).search.places).toEqual([
      { id: 'p0', label: 'Fixture Town, ZZ', kind: 'city' },
    ]);
    // The older answer arrives last and is dropped.
    release();
    await tick(50);
    expect(dataOf(hook).search.places).toEqual([
      { id: 'p0', label: 'Fixture Town, ZZ', kind: 'city' },
    ]);
    expect(requests('POST', '/v1/geo/autocomplete').map((request) => request.body)).toEqual([
      { q: 'Fixt', kind: 'place' },
      { q: 'Fix', kind: 'place' },
    ]);
  });

  it('the search text never reaches the router', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('who sets the rates');
    });
    await tick(300);
    await until(() => dataOf(hook).search.offices.length === 1);
    act(() => {
      dataOf(hook).search.onOpenOffice(WARD_3.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/office/${WARD_3.slug}` }]);
    for (const call of routerCalls) {
      expect(call.path ?? '').not.toContain('who');
      expect(call.path ?? '').not.toContain('rates');
    }
  });

  it('a People row follows its person through E-PPL-03', async () => {
    useRoutes({
      [`POST /v1/people/${LEE.id}/follow`]: json(200, { following: true }),
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('lee');
    });
    await tick(300);
    await until(() => dataOf(hook).search.people.length === 1);
    act(() => {
      dataOf(hook).search.people[0]?.onToggleFollow?.();
    });
    await until(() => requests('POST', `/v1/people/${LEE.id}/follow`).length === 1);
    expect(requests('DELETE', `/v1/people/${LEE.id}/follow`)).toEqual([]);
    // The typed text is never sent with the follow.
    expect(JSON.stringify(requests('POST', `/v1/people/${LEE.id}/follow`))).not.toContain('lee');
  });

  it('records the click, then opens the office', async () => {
    useRoutes({ 'GET /v1/search': json(200, searchResult('s1')) });
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('ward');
    });
    await tick(300);
    await until(() => dataOf(hook).search.offices.length === 1);
    act(() => {
      dataOf(hook).search.onOpenOffice(WARD_3.id);
    });
    // The office opens at once, without waiting for the click.
    expect(routerCalls).toEqual([{ op: 'push', path: `/office/${WARD_3.slug}` }]);
    await tick(10);
    expect(requests('POST', '/v1/search/s1/click').map((request) => request.body)).toEqual([
      { officeId: WARD_3.id },
    ]);
  });

  it('sends no click for a search with no searchId', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('ward');
    });
    await tick(300);
    await until(() => dataOf(hook).search.offices.length === 1);
    act(() => {
      dataOf(hook).search.onOpenOffice(WARD_3.id);
    });
    await tick(10);
    expect(stub.requests.filter((request) => request.path.endsWith('/click'))).toEqual([]);
    expect(routerCalls).toEqual([{ op: 'push', path: `/office/${WARD_3.slug}` }]);
  });

  it('a place flies the map', async () => {
    const hook = await withMap();
    act(() => {
      dataOf(hook).search.onFocusChange(true);
      dataOf(hook).search.onQueryChange('Fixture Town');
    });
    await tick(250);
    await until(() => dataOf(hook).search.places.length === 1);
    act(() => {
      dataOf(hook).search.onSelectPlace('p0');
    });
    const data = dataOf(hook);
    expect(data.mode).toBe('map');
    expect(data.search.active).toBe(false);
    expect(data.search.places).toEqual([]);
    expect(data.map.props?.cameraRequest).toEqual({
      seq: 1,
      kind: 'point',
      point: [RALEIGH.lng, RALEIGH.lat],
      zoom: 10,
      // The town itself is opened once the map is there.
      choose: 'city',
    });
    // A place id no longer offered does nothing.
    act(() => {
      dataOf(hook).search.onSelectPlace('p0');
    });
    expect(dataOf(hook).map.props?.cameraRequest?.seq).toBe(1);
  });

  it('does not follow a place outside the covered areas', async () => {
    useRoutes({
      'POST /v1/geo/autocomplete': json(200, {
        items: [{ ...RALEIGH, lat: 21.31, lng: -157.86 }],
        nextCursor: null,
        attribution: null,
      }),
    });
    const hook = await withMap();
    act(() => {
      dataOf(hook).search.onQueryChange('Fixture Island');
    });
    await tick(250);
    await until(() => dataOf(hook).search.places.length === 1);
    act(() => {
      dataOf(hook).search.onSelectPlace('p0');
    });
    expect(dataOf(hook).mode).toBe('grid');
    expect(dataOf(hook).map.props?.cameraRequest).toBeNull();
  });

  it('near me flies to the device', async () => {
    const original = location.getCurrentPosition.bind(location);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(location, 'getCurrentPosition').mockImplementation(async () => {
      await gate;
      return original();
    });
    locationFake.scriptPosition({ kind: 'position', lat: 35.78, lng: -78.64, precision: 'exact' });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onNearMe();
    });
    expect(dataOf(hook).map.nearMe).toEqual({ status: 'asking', failure: null });
    await tick();
    expect(dataOf(hook).map.nearMe).toEqual({ status: 'locating', failure: null });
    release();
    await tick();
    expect(dataOf(hook).map.nearMe).toEqual({ status: 'idle', failure: null });
    expect(propsOf(hook).cameraRequest).toEqual({
      seq: 1,
      kind: 'point',
      point: [-78.64, 35.78],
      zoom: 11,
    });
  });

  it('drops a camera request once its move has ended, and only that one', async () => {
    locationFake.scriptPermission('blocked');
    const hook = await withMap({ me: fixtureMe({ location: WITH_PLACE }) });
    act(() => {
      propsOf(hook).onNearMe();
    });
    await tick();
    expect(propsOf(hook).cameraRequest?.seq).toBe(1);
    act(() => {
      propsOf(hook).onCameraRequestEnd(0);
    });
    expect(propsOf(hook).cameraRequest?.seq).toBe(1);
    act(() => {
      propsOf(hook).onCameraRequestEnd(1);
    });
    expect(propsOf(hook).cameraRequest).toBeNull();
  });

  it('near me failures', async () => {
    locationFake.scriptPermission('blocked');
    const hook = await withMap({ me: fixtureMe({ location: WITH_PLACE }) });
    act(() => {
      propsOf(hook).onNearMe();
    });
    await tick();
    expect(locationFake.calls).toEqual([{ op: 'getPermission' }]);
    expect(dataOf(hook).map.nearMe).toEqual({ status: 'idle', failure: 'blocked' });
    expect(propsOf(hook).cameraRequest).toEqual({
      seq: 1,
      kind: 'bounds',
      bounds: HOME,
      maxZoom: 12,
    });

    locationFake.scriptPermission('granted');
    locationFake.scriptPosition({ kind: 'position', lat: 30, lng: -40, precision: 'exact' });
    act(() => {
      propsOf(hook).onNearMe();
    });
    await tick();
    expect(dataOf(hook).map.nearMe).toEqual({ status: 'idle', failure: 'outside_us' });
    // No new camera request.
    expect(propsOf(hook).cameraRequest?.seq).toBe(1);
    // The fake records operations only, never a coordinate.
    for (const call of locationFake.calls) {
      expect(Object.keys(call)).toEqual(['op']);
    }
  });

  it('asks for the permission once when it was never asked', async () => {
    locationFake.scriptPermission('undetermined');
    locationFake.scriptRequest('denied');
    const hook = await withMap();
    act(() => {
      propsOf(hook).onNearMe();
    });
    await tick();
    expect(locationFake.calls).toEqual([{ op: 'getPermission' }, { op: 'requestPermission' }]);
    expect(dataOf(hook).map.nearMe).toEqual({ status: 'idle', failure: 'denied' });
    // No home area: no camera request.
    expect(propsOf(hook).cameraRequest).toBeNull();
  });

  it('opens a linked office once, then follows a different district', async () => {
    useRoutes({
      [`GET /v1/offices/${TREASURER.slug}`]: json(200, TREASURER),
      [`GET /v1/offices/${WARD_3.slug}`]: json(200, {
        ...WARD_3,
        outline: { svg: 'M0 0 L10 0 L10 10 Z', bbox: OUTLINE_BBOX },
      }),
    });
    const hook = await withMap({ office: TREASURER.slug });
    await until(() => propsOf(hook).selection !== null);
    const data = dataOf(hook);
    expect(data.mode).toBe('map');
    expect(propsOf(hook).selection).toMatchObject({
      kind: 'district',
      districtId: TREASURER.district.id,
    });
    expect(propsOf(hook).cameraRequest).toMatchObject({ kind: 'bounds', maxZoom: 14 });
    expect(propsOf(hook).filter.level).toBeNull();
    const props = { view: null, office: TREASURER.slug, mapRef: { current: handle } };
    hook.rerender(props);
    expect(propsOf(hook).cameraRequest).toBe(data.map.props?.cameraRequest);
    hook.rerender({ ...props, office: WARD_3.slug });
    await until(() => propsOf(hook).selection?.districtId === WARD_3.district.id);
    expect(propsOf(hook).selection).toMatchObject({ districtId: WARD_3.district.id });
    expect(propsOf(hook).cameraRequest?.seq).toBeGreaterThan(
      data.map.props?.cameraRequest?.seq ?? 0,
    );
  });

  it('an office opened from a link keeps its own level and lifts any other', async () => {
    useRoutes({
      [`GET /v1/offices/${TREASURER.slug}`]: json(200, TREASURER),
      [`GET /v1/offices/${WARD_3.slug}`]: json(200, WARD_3),
    });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onLevelChange('county');
    });
    const props = { view: null, mapRef: { current: handle } };
    hook.rerender({ ...props, office: TREASURER.slug });
    await until(() => propsOf(hook).selection !== null);
    expect(propsOf(hook).filter.level).toBe('county');
    // A local office is not among the county's: every level shows again, in the filters too.
    hook.rerender({ ...props, office: WARD_3.slug });
    await until(() => propsOf(hook).filter.level === null);
    expect(dataOf(hook).filters.level).toBeNull();
    expect(propsOf(hook).selection).toMatchObject({ districtId: WARD_3.district.id });
  });

  it('clears the link once and can open the same office again', async () => {
    useRoutes({ [`GET /v1/offices/${TREASURER.slug}`]: json(200, TREASURER) });
    const set = vi.spyOn(routerModule.router, 'setParams');
    const hook = await withMap({ office: TREASURER.slug });
    await until(() => dataOf(hook).map.sheet !== null);
    act(() => dataOf(hook).map.sheet?.onClose());
    expect(set).toHaveBeenCalledTimes(1);
    expect(propsOf(hook).selection).toBeNull();
    expect(dataOf(hook).map.clearedSeq).toBe(1);
    const props = { mapRef: { current: handle }, view: 'map' as const, office: null };
    hook.rerender(props);
    hook.rerender({ ...props, office: TREASURER.slug });
    await until(() => propsOf(hook).selection !== null);
    act(() => {
      propsOf(hook).onSelectionChange(propsOf(hook).selection, 'press');
    });
    expect(set).toHaveBeenCalledTimes(2);
    expect(dataOf(hook).map.clearedSeq).toBe(1);
    set.mockRestore();
  });

  it('leaves the plain map on a missing office and never requests a null slug', async () => {
    const set = vi.spyOn(routerModule.router, 'setParams');
    useRoutes({ 'GET /v1/offices/zz-missing': apiError(404, 'not_found') });
    const hook = await withMap();
    expect(stub.requests.some((r) => r.path.startsWith('/v1/offices/'))).toBe(false);
    hook.rerender({ view: null, office: 'zz-missing', mapRef: { current: handle } });
    await until(() => set.mock.calls.length === 1);
    expect(dataOf(hook).mode).toBe('map');
    expect(propsOf(hook).selection).toBeNull();
    expect(dataOf(hook).map.clearedSeq).toBe(0);
    set.mockRestore();
  });

  it('opens on the map for view=map', async () => {
    const hook = await loaded({ view: 'map' });
    expect(dataOf(hook).mode).toBe('map');
    act(() => {
      dataOf(hook).onModeChange('grid');
    });
    expect(dataOf(hook).mode).toBe('grid');
  });

  it('opens on All, over the home area of a viewer with districts', async () => {
    const hook = await withMap({ me: fixtureMe({ location: WITH_PLACE }) });
    expect(propsOf(hook).filter.level).toBeNull();
    // The map opens on the home area and marks nothing on it as the viewer's.
    expect(Object.keys(propsOf(hook))).not.toContain('viewerDistricts');
    expect(propsOf(hook).homeBounds).toEqual(HOME);
    expect(requests('GET', '/v1/me/districts')).toHaveLength(1);
    hook.unmount();

    queryClientFake.reset();
    stub.requests.length = 0;
    const without = await withMap({ me: fixtureMe() });
    expect(propsOf(without).filter.level).toBeNull();
    expect(propsOf(without).homeBounds).toBeNull();
    expect(requests('GET', '/v1/me/districts')).toEqual([]);
  });

  it('opens on the districts at the centre of a ZIP code, and not on the whole state', async () => {
    const STATE_BOX: [number, number, number, number] = [-84.3, 33.8, -75.4, 36.6];
    useRoutes({
      'GET /v1/me/districts': json(200, {
        districts: [{ ...LOCAL_DISTRICT, approximate: true }],
      }),
    });
    const hook = await withMap({
      me: fixtureMe({ location: { ...WITH_PLACE, precision: 'approx', bbox: STATE_BOX } }),
    });
    expect(propsOf(hook).homeBounds).toEqual(HOME);
  });

  it('the map waits for the viewer’s districts', async () => {
    const BBOX: [number, number, number, number] = [-80.2, 35.3, -79.8, 35.7];
    const withBox = fixtureMe({ location: { ...WITH_PLACE, bbox: BBOX } });
    const stubbed = globalThis.fetch;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.endsWith('/v1/me/districts')) await gate;
      return stubbed(input, init);
    });
    useRoutes({ 'GET /v1/me/districts': apiError(500, 'internal') });
    const hook = await loaded({ me: withBox });
    await tick(50);
    // The home area decides the first open at the map's mount, so the map has no props before it is known.
    expect(dataOf(hook).map.props).toBeNull();

    release();
    await until(() => dataOf(hook).map.props !== null);
    expect(propsOf(hook).homeBounds).toEqual(BBOX);
  });

  it('the first map open of a session asks for the sequence, and the map’s first report uses it up', async () => {
    const hook = await withMap({ me: fixtureMe({ location: WITH_PLACE }) });
    expect(propsOf(hook).homeBounds).toEqual(HOME);
    expect(propsOf(hook).firstOpenSequence).toBe(true);
    act(() => {
      propsOf(hook).onStateChange('loading');
    });
    expect(propsOf(hook).firstOpenSequence).toBe(false);
    hook.unmount();

    // A later open in the same session, by the same person, plays nothing.
    queryClientFake.reset();
    const later = await withMap({ me: fixtureMe({ location: WITH_PLACE }) });
    expect(propsOf(later).firstOpenSequence).toBe(false);
  });

  it('asks for no sequence without a home area', async () => {
    const hook = await withMap({ me: fixtureMe() });
    expect(propsOf(hook).homeBounds).toBeNull();
    expect(propsOf(hook).firstOpenSequence).toBe(false);
  });

  it('the place sheet follows the selection and the sort', async () => {
    useRoutes({
      'GET /v1/offices': (request) =>
        request.query.sort === 'pay'
          ? apiError(422, 'area_too_large')
          : json(200, officePage([TREASURER, COMMISSION], 2)),
    });
    const hook = await withMap();
    // A district that is no state, county, city or township lists its own offices.
    const selection: MapSelection = {
      kind: 'district',
      districtId: 'd-fixture-ward',
      tileId: 9,
      level: 'local',
      districtKind: 'ward',
      name: 'Fixture Ward 3',
      officeCount: null,
      outline: null,
    };
    act(() => {
      propsOf(hook).onSelectionChange(selection, 'press');
    });
    await until(() => dataOf(hook).map.sheet?.offices.status === 'end');
    expect(requests('GET', '/v1/offices').map((request) => request.query)).toEqual([
      { district: 'd-fixture-ward', sort: 'opportunity', limit: '20' },
    ]);
    expect(requests('GET', '/v1/map/places/d-fixture-ward')).toEqual([]);
    expect(dataOf(hook).map.sheet?.byLevel).toBeNull();
    expect(dataOf(hook).map.sheet?.filtered).toBe(false);
    expect(dataOf(hook).map.sheet?.place).toEqual({
      name: 'Fixture Ward 3',
      officeCount: null,
      position: 1,
      of: 2,
    });

    act(() => {
      dataOf(hook).onSelectSort('ease');
    });
    await until(() =>
      requests('GET', '/v1/offices').some(
        (request) => request.query.district === 'd-fixture-ward' && request.query.sort === 'ease',
      ),
    );
    // A sort narrows nothing.
    expect(dataOf(hook).map.sheet?.filtered).toBe(false);

    act(() => {
      dataOf(hook).onSelectSort('pay');
    });
    await until(() => dataOf(hook).map.sheet?.errorCode !== null);
    expect(dataOf(hook).map.sheet?.errorCode).toBe('area_too_large');

    act(() => {
      dataOf(hook).map.sheet?.onSwipePlace('next');
    });
    expect(selectNeighbor).toHaveBeenCalledWith('next');
    act(() => {
      dataOf(hook).map.sheet?.onClose();
    });
    expect(dataOf(hook).map.sheet).toBeNull();
  });

  it('goes back the way a person came: to the state a county was chosen from, then to the map', async () => {
    const hook = await withMap();
    const place = (id: string, kind: string, name: string, listCount: number): MapSelection => ({
      kind: 'district',
      districtId: id,
      tileId: null,
      level: kind === 'state' ? 'state' : 'county',
      districtKind: kind,
      name,
      officeCount: null,
      listCount,
      outline: null,
    });
    const view = (zoom: number): MapViewport => ({
      bounds: [-90, 30, -80, 40],
      zoom,
      area: 'lower48',
    });
    const look = (zoom: number): void => {
      act(() => {
        propsOf(hook).onViewportChange(view(zoom));
      });
    };
    const choose = (next: MapSelection): void => {
      act(() => {
        propsOf(hook).onSelectionChange(next, 'press');
      });
    };
    const sheet = (): ExploreMapSheet | null => dataOf(hook).map.sheet;

    look(4);
    choose(place('d-fixture-state', 'state', 'Fixture State', 1200));
    // What the number on the map said stands until the list answers.
    expect(sheet()?.place).toMatchObject({ name: 'Fixture State', of: 1200 });
    expect(sheet()?.listCount).toBe(1200);
    expect(sheet()?.back).toBeNull();
    look(6);
    choose(place('d-fixture-county', 'county', 'Fixture County', 90));
    expect(sheet()?.back).toBe('Fixture State');

    act(() => {
      sheet()?.onClose();
    });
    expect(sheet()?.place?.name).toBe('Fixture State');
    expect(propsOf(hook).cameraRequest).toEqual({ seq: 1, kind: 'view', view: view(6) });

    // Escape on the map is the same step.
    act(() => {
      propsOf(hook).onSelectionChange(null, 'key');
    });
    expect(sheet()).toBeNull();
    expect(propsOf(hook).cameraRequest).toEqual({ seq: 2, kind: 'view', view: view(4) });

    // A sheet dragged away, and a press on open water, leave every place at once and move nothing.
    choose(place('d-fixture-state', 'state', 'Fixture State', 1200));
    choose(place('d-fixture-county', 'county', 'Fixture County', 90));
    act(() => {
      sheet()?.onDismiss?.();
    });
    expect(sheet()).toBeNull();
    expect(propsOf(hook).cameraRequest?.seq).toBe(2);
  });

  it('goes back to where the map was going, and to a place it had not shown yet', async () => {
    const hook = await withMap();
    const place = (id: string, kind: string): MapSelection => ({
      kind: 'district',
      districtId: id,
      tileId: null,
      level: kind === 'state' ? 'state' : 'county',
      districtKind: kind,
      name: `Fixture ${kind}`,
      officeCount: null,
      listCount: 90,
      outline: null,
    });
    const view = (zoom: number): MapViewport => ({
      bounds: [-90, 30, -80, 40],
      zoom,
      area: 'lower48',
    });
    const choose = (next: MapSelection): void => {
      act(() => {
        propsOf(hook).onSelectionChange(next, 'press');
      });
    };
    const back = (): void => {
      act(() => {
        dataOf(hook).map.sheet?.onClose();
      });
    };
    act(() => {
      propsOf(hook).onViewportChange(view(4));
    });
    choose(place('d-fixture-state', 'state'));
    // A county pressed before the map has said where the state's view is.
    choose(place('d-fixture-county', 'county'));
    back();
    expect(dataOf(hook).map.sheet?.place?.name).toBe('Fixture state');
    expect(propsOf(hook).cameraRequest).toEqual({ seq: 1, kind: 'chosen' });
    back();
    expect(propsOf(hook).cameraRequest).toEqual({ seq: 2, kind: 'view', view: view(4) });

    // A place pressed on the way back leads back to the view that way was going to.
    choose(place('d-fixture-state', 'state'));
    act(() => {
      propsOf(hook).onViewportChange(view(6));
    });
    back();
    choose(place('d-fixture-county', 'county'));
    back();
    expect(propsOf(hook).cameraRequest).toEqual({ seq: 4, kind: 'view', view: view(4) });
  });

  it('a number of the map stands only while its filters do, on the way back too', async () => {
    useRoutes({
      'GET /v1/map/places/d-fixture-county': (request) =>
        request.query.issue === undefined ? { kind: 'hang' } : apiError(500, 'internal'),
      'GET /v1/map/places/d-fixture-state': { kind: 'hang' },
    });
    const hook = await withMap();
    const choose = (id: string, kind: 'state' | 'county', listCount: number): void => {
      act(() => {
        propsOf(hook).onSelectionChange(
          {
            kind: 'district',
            districtId: id,
            tileId: null,
            level: kind,
            districtKind: kind,
            name: `Fixture ${kind}`,
            officeCount: listCount,
            listCount,
            outline: null,
          },
          'press',
        );
      });
    };
    const sheet = (): ExploreMapSheet | null => dataOf(hook).map.sheet;
    choose('d-fixture-state', 'state', 7281);
    choose('d-fixture-county', 'county', 312);
    expect(sheet()?.listCount).toBe(312);

    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    expect(sheet()?.listCount).toBeNull();
    expect(sheet()?.place).toMatchObject({ officeCount: null, of: 0 });
    // And no old number once the answer has failed.
    await until(() => sheet()?.byLevel?.status === 'error');
    expect(sheet()?.listCount).toBeNull();
    expect(sheet()?.place).toMatchObject({ officeCount: null, of: 0 });

    act(() => {
      sheet()?.onClose();
    });
    expect(sheet()?.place?.name).toBe('Fixture state');
    expect(sheet()?.listCount).toBeNull();
    act(() => {
      dataOf(hook).onSelectIssue(null);
    });
    expect(sheet()?.listCount).toBe(7281);
  });

  it("the list of one district's offices takes the filters the map draws by", async () => {
    useRoutes({ 'GET /v1/offices': json(200, officePage([TREASURER], 1)) });
    const hook = await withMap();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    act(() => {
      dataOf(hook).onApplyFilters({ ...dataOf(hook).filters, minPayCents: 4_000_000 });
    });
    act(() => {
      propsOf(hook).onSelectionChange(
        {
          kind: 'place',
          districtId: 'd-fixture-city',
          tileId: 31,
          point: [-80, 35.5],
          officeCount: 5,
          matchCount: 1,
          officeSlug: null,
          glyphType: 'city-council',
          level: 'local',
          sizeBucket: 'large',
        },
        'press',
      );
    });
    await until(() => dataOf(hook).map.sheet?.offices.status === 'end');
    expect(
      requests('GET', '/v1/offices')
        .filter((request) => request.query.district !== undefined)
        .at(-1)?.query,
    ).toEqual({
      district: 'd-fixture-city',
      issue: 'climate',
      minPay: '4000000',
      sort: 'opportunity',
      limit: '20',
    });
    expect(dataOf(hook).map.sheet?.filtered).toBe(true);
    // The count is of the offices that pass the filters, as the pin's own.
    expect(dataOf(hook).map.sheet?.place?.of).toBe(1);
    expect(propsOf(hook).filter).toMatchObject({ issueId: 'climate', minPayCents: 4_000_000 });
  });

  it('a county lists its offices by level, and reads the rows of each open level', async () => {
    const place: MapPlace = {
      district: {
        id: 'd-fixture-county',
        tileId: 9,
        name: 'Fixture County',
        level: 'county',
        geometryQuality: 'exact',
      },
      kind: 'county',
      state: 'ZZ',
      complete: true,
      total: 9,
      groups: [
        { level: 'federal', count: 0, approximate: 0, types: [] },
        { level: 'state', count: 2, approximate: 0, types: [] },
        { level: 'county', count: 5, approximate: 0, types: [] },
        { level: 'local', count: 0, approximate: 0, types: [] },
        { level: 'special', count: 2, approximate: 2, types: [] },
      ],
    };
    useRoutes({
      'GET /v1/map/places/d-fixture-county': json(200, place),
      'GET /v1/offices': (request) =>
        request.query.level === 'county'
          ? json(
              200,
              request.query.cursor === undefined
                ? { ...officePage([TREASURER, COMMISSION, WARD_3, SCHOOL], 5), nextCursor: 'rest' }
                : officePage([WATER], null),
            )
          : request.query.level === 'special'
            ? json(200, officePage([WATER], 2))
            : json(200, officePage([], 0)),
    });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onSelectionChange(
        {
          kind: 'district',
          districtId: 'd-fixture-county',
          tileId: 9,
          level: 'county',
          districtKind: 'county',
          name: 'Fixture County',
          officeCount: 5,
          outline: null,
        },
        'press',
      );
    });
    expect(dataOf(hook).map.sheet?.byLevel).toMatchObject({ status: 'loading', groups: [] });
    await until(() => dataOf(hook).map.sheet?.byLevel?.status === 'ready');
    await until(
      () => dataOf(hook).map.sheet?.byLevel?.groups.every((group) => !group.loading) === true,
    );
    const byLevel = dataOf(hook).map.sheet?.byLevel;
    expect(byLevel).toMatchObject({ level: 'county', total: 9, complete: true });
    // Its own level first, then the levels inside it, then the levels it lies in; none without an office.
    expect(byLevel?.groups.map((group) => [group.level, group.count, group.open])).toEqual([
      ['county', 5, true],
      ['special', 2, true],
      // The first two levels stand open; each other one shows its name and its count.
      ['state', 2, false],
    ]);
    // Three rows of the county's five, and the rest one press away.
    const [county, special] = byLevel?.groups ?? [];
    expect(county?.offices.map((entry) => entry.office.id)).toEqual([
      TREASURER.id,
      COMMISSION.id,
      WARD_3.id,
    ]);
    expect(county?.more).toBe('all');
    expect(special?.approximate).toBe(2);
    // The flat list of the district is not asked for.
    const asked = requests('GET', '/v1/offices').filter(
      (request) => request.query.place !== undefined,
    );
    expect(asked.map((request) => request.query.level).sort()).toEqual(['county', 'special']);
    expect(asked[0]?.query).toMatchObject({
      place: 'd-fixture-county',
      sort: 'opportunity',
    });
    // The three rows a level shows and one more, and no row that nobody asked to see.
    expect(asked.map((request) => request.query.limit)).toEqual(['4', '4']);
    expect(
      requests('GET', '/v1/offices').filter((request) => request.query.district !== undefined),
    ).toEqual([]);

    // "Show all" shows what was read at once and reads on from there, for its own level alone.
    act(() => {
      county?.onMore();
    });
    expect(dataOf(hook).map.sheet?.byLevel?.groups[0]?.offices).toHaveLength(4);
    await until(() => dataOf(hook).map.sheet?.byLevel?.groups[0]?.offices.length === 5);
    expect(dataOf(hook).map.sheet?.byLevel?.groups[0]?.more).toBeNull();
    const further = requests('GET', '/v1/offices').filter(
      (request) => request.query.cursor !== undefined,
    );
    expect(further.map(({ query }) => [query.level, query.limit, query.cursor])).toEqual([
      ['county', '20', 'rest'],
    ]);

    // One press opens a closed level, and only then are its rows asked for.
    act(() => {
      dataOf(hook).map.sheet?.byLevel?.groups[2]?.onToggle();
    });
    expect(dataOf(hook).map.sheet?.byLevel?.groups[2]).toMatchObject({
      level: 'state',
      open: true,
    });
    await until(() => dataOf(hook).map.sheet?.byLevel?.groups[2]?.loading === false);
    expect(
      requests('GET', '/v1/offices')
        .filter(({ query }) => query.place !== undefined && query.level === 'state')
        .map(({ query }) => query.limit),
    ).toEqual(['4']);

    // Closing a level keeps its count and hides its rows.
    act(() => {
      dataOf(hook).map.sheet?.byLevel?.groups[1]?.onToggle();
    });
    expect(dataOf(hook).map.sheet?.byLevel?.groups[1]).toMatchObject({
      level: 'special',
      count: 2,
      open: false,
    });

    // A row of a group highlights its district on the map.
    act(() => {
      dataOf(hook).map.sheet?.onHoverOffice(TREASURER.id);
    });
    expect(propsOf(hook).highlight).toEqual({
      tileId: TREASURER.district.tileId,
      level: TREASURER.district.level,
    });
  });

  it('a change of level keeps a county open and narrows its list, and closes what is of one level', async () => {
    const hook = await withMap();
    const county = COUNTY_SELECTION;
    const select = (selection: MapSelection): void => {
      act(() => {
        propsOf(hook).onSelectionChange(selection, 'press');
      });
      expect(propsOf(hook).selection).toMatchObject({ districtId: selection.districtId });
    };
    select(county);
    act(() => {
      propsOf(hook).onLevelChange('state');
    });
    expect(propsOf(hook).filter.level).toBe('state');
    expect(propsOf(hook)).toMatchObject({ selection: county, highlight: null });
    expect(dataOf(hook).map.sheet).toMatchObject({ level: 'state', filtered: false });
    // The sheet itself leads back to every level, with the county still open.
    act(() => {
      dataOf(hook).map.sheet?.onShowAllLevels();
    });
    expect(dataOf(hook).filters.level).toBeNull();
    expect(propsOf(hook).selection).toEqual(county);
    expect(dataOf(hook).map.sheet?.level).toBeNull();

    // A district of one level goes with another level, chosen on the map or among the filters.
    const court = { ...COUNTY_SELECTION, districtKind: 'court' };
    select(court);
    act(() => {
      propsOf(hook).onLevelChange('county');
    });
    expect(propsOf(hook).selection).toEqual(court);
    act(() => {
      dataOf(hook).onApplyFilters({ ...dataOf(hook).filters, level: 'federal' });
    });
    expect(propsOf(hook)).toMatchObject({ selection: null, highlight: null });
    expect(dataOf(hook).map.sheet).toBeNull();
    // Another filter with the same level changes nothing there.
    select(court);
    act(() => {
      dataOf(hook).onApplyFilters({ ...dataOf(hook).filters, fitsDayJob: true });
    });
    expect(propsOf(hook).selection).toEqual(court);
  });

  it('a place chosen on the map while searching closes search, so its offices show', async () => {
    const hook = await withMap();
    act(() => {
      dataOf(hook).search.onFocusChange(true);
      dataOf(hook).search.onQueryChange('ward');
    });
    await until(() => dataOf(hook).search.offices.length === 1);
    act(() => {
      propsOf(hook).onSelectionChange(COUNTY_SELECTION, 'press');
    });
    expect(dataOf(hook).search).toMatchObject({ active: false, status: 'idle' });
    expect(dataOf(hook).map.sheet).not.toBeNull();
    // Letting a place go again is no reason to leave a search.
    act(() => {
      dataOf(hook).search.onQueryChange('ward');
    });
    act(() => {
      propsOf(hook).onSelectionChange(null, 'clear');
    });
    expect(dataOf(hook).search.active).toBe(true);
  });

  it("the filters narrow a place's counts and rows", async () => {
    useRoutes({
      'GET /v1/map/places/d-fixture-county': json(200, {
        district: {
          id: 'd-fixture-county',
          tileId: 9,
          name: 'Fixture County',
          level: 'county',
          geometryQuality: 'exact',
        },
        kind: 'county',
        state: 'ZZ',
        complete: true,
        total: 0,
        groups: [],
      } satisfies MapPlace),
    });
    const hook = await withMap();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    act(() => {
      propsOf(hook).onSelectionChange(
        {
          kind: 'district',
          districtId: 'd-fixture-county',
          tileId: 9,
          level: 'county',
          districtKind: 'county',
          name: 'Fixture County',
          officeCount: 5,
          outline: null,
        },
        'press',
      );
    });
    await until(() => dataOf(hook).map.sheet?.byLevel?.status === 'ready');
    expect(requests('GET', '/v1/map/places/d-fixture-county').at(-1)?.query).toEqual({
      issue: 'climate',
    });
    expect(dataOf(hook).map.sheet?.byLevel?.groups).toEqual([]);
    expect(dataOf(hook).map.sheet?.filtered).toBe(true);
  });

  it('a place whose counts cannot be read says so and reads them again', async () => {
    let answers = 0;
    useRoutes({
      'GET /v1/map/places/d-fixture-county': () => {
        answers += 1;
        return answers === 1
          ? apiError(500, 'internal')
          : json(200, { ...COUNTY_PLACE, total: 0, groups: [] } satisfies MapPlace);
      },
    });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onSelectionChange(COUNTY_SELECTION, 'press');
    });
    await until(() => dataOf(hook).map.sheet?.byLevel?.status === 'error');
    expect(dataOf(hook).map.sheet?.byLevel).toMatchObject({ errorCode: 'internal', groups: [] });
    // The list of the district alone is no answer to "every office of the place": it is not asked for.
    expect(
      requests('GET', '/v1/offices').filter((request) => request.query.district !== undefined),
    ).toEqual([]);
    act(() => {
      dataOf(hook).map.sheet?.byLevel?.onRetry();
    });
    await until(() => dataOf(hook).map.sheet?.byLevel?.status === 'ready');
    expect(dataOf(hook).map.sheet?.byLevel?.errorCode).toBeNull();
  });

  it('a level whose offices cannot be read says so and reads them again', async () => {
    let answers = 0;
    useRoutes({
      'GET /v1/map/places/d-fixture-county': json(200, {
        ...COUNTY_PLACE,
        total: 1,
        groups: [{ level: 'county', count: 1, approximate: 0, types: [] }],
      } satisfies MapPlace),
      'GET /v1/offices': (request) => {
        if (request.query.place === undefined) return json(200, officePage([], 0));
        answers += 1;
        return answers === 1 ? apiError(500, 'internal') : json(200, officePage([TREASURER], 1));
      },
    });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onSelectionChange(COUNTY_SELECTION, 'press');
    });
    const county = (): ExplorePlaceGroup | undefined => dataOf(hook).map.sheet?.byLevel?.groups[0];
    await until(() => county()?.failed === true);
    // No "Show all" over rows that were never read.
    expect(county()).toMatchObject({ count: 1, loading: false, more: null, offices: [] });
    act(() => {
      county()?.onRetry();
    });
    await until(() => county()?.offices.length === 1);
    expect(county()).toMatchObject({ failed: false, loading: false, more: null });
  });

  describe('the list of one district', () => {
    const WARD: MapSelection = {
      kind: 'district',
      districtId: 'd-fixture-ward',
      tileId: 9,
      level: 'county',
      districtKind: null,
      name: 'Fixture Ward',
      officeCount: null,
      outline: null,
    };
    const OTHER: MapSelection = { ...WARD, districtId: 'd-fixture-other', tileId: 10 };
    /** Forty-one offices; the second page starts with the last office of the first. */
    const seats = Array.from({ length: 41 }, (_, index) => ({
      ...TREASURER,
      id: `01890000-0000-7000-8000-0000000${String(41_000 + index)}`,
      slug: `fixture-seat-${String(index)}`,
    }));
    const PAGES: Readonly<Record<string, object>> = {
      first: { ...officePage(seats.slice(0, 20), 41), nextCursor: 'second' },
      second: { ...officePage(seats.slice(19, 40), null), nextCursor: 'third' },
      third: officePage(seats.slice(40), null),
    };
    const choose = (hook: Hook, selection: MapSelection): void => {
      act(() => {
        propsOf(hook).onSelectionChange(selection, 'press');
      });
    };
    const sheetOf = (hook: Hook) => {
      const { sheet } = dataOf(hook).map;
      if (sheet === null) throw new Error('nothing is chosen');
      return sheet;
    };
    const cursors = (district: string): (string | undefined)[] =>
      requests('GET', '/v1/offices')
        .filter(({ query }) => query.district === district)
        .map(({ query }) => query.cursor);

    it('reads the next page when it is asked for, and a page that failed from its own cursor', async () => {
      let refused = 0;
      useRoutes({
        'GET /v1/offices': ({ query }) => {
          if (query.district === undefined) return json(200, officePage([], 0));
          if (query.cursor === 'second' && refused === 0) {
            refused += 1;
            return apiError(500, 'internal');
          }
          return json(200, PAGES[query.cursor ?? 'first']);
        },
      });
      const hook = await withMap();
      choose(hook, WARD);
      await until(() => sheetOf(hook).offices.status === 'ready');
      // Nothing reads on by itself.
      await tick(2000);
      expect(cursors('d-fixture-ward')).toEqual([undefined]);
      expect(sheetOf(hook)).toMatchObject({ listTotal: 41, errorCode: null });
      expect(sheetOf(hook).offices.items).toHaveLength(20);
      act(() => {
        sheetOf(hook).offices.onEndReached();
      });
      await until(() => sheetOf(hook).offices.status === 'moreFailed');
      expect(sheetOf(hook).offices.items).toHaveLength(20);
      expect(sheetOf(hook)).toMatchObject({ listTotal: 41, errorCode: null });
      act(() => {
        sheetOf(hook).offices.onRetryMore();
      });
      await until(() => sheetOf(hook).offices.status === 'ready');
      expect(cursors('d-fixture-ward')).toEqual([undefined, 'second', 'second']);
      expect(sheetOf(hook).offices.items).toHaveLength(40);
      act(() => {
        sheetOf(hook).offices.onEndReached();
      });
      await until(() => sheetOf(hook).offices.status === 'end');
      const ids = sheetOf(hook).offices.items.map((entry) => entry.office.id);
      expect(ids).toEqual(seats.map(({ id }) => id));
      // Every row is there: nothing is said of how many are.
      expect(sheetOf(hook).listTotal).toBeNull();
    });

    it('a number lower than the rows is not said, and neither is the number of a part', async () => {
      useRoutes({
        'GET /v1/offices': ({ query }) =>
          query.district === undefined
            ? json(200, officePage([], 0))
            : json(200, {
                ...officePage(seats.slice(0, 20), query.district === 'd-fixture-ward' ? 3 : null),
                nextCursor: 'second',
              }),
      });
      const hook = await withMap();
      choose(hook, WARD);
      await until(() => sheetOf(hook).offices.status === 'ready');
      expect(sheetOf(hook).listTotal).toBeNull();
      choose(hook, OTHER);
      await until(
        () => cursors('d-fixture-other').length === 1 && sheetOf(hook).offices.items.length === 20,
      );
      // Twenty are read and more are to come: "1 of 20 offices" would be a wrong count.
      expect(sheetOf(hook)).toMatchObject({ listTotal: null, place: { of: null } });
    });

    it('an answer that comes late stays with the place it was asked for', async () => {
      let answer = (): void => undefined;
      const ready = new Promise<void>((resolve) => {
        answer = resolve;
      });
      useRoutes({
        'GET /v1/offices': ({ query }) => {
          if (query.district === 'd-fixture-other') return json(200, officePage([WATER], 1));
          if (query.district === undefined) return json(200, officePage([], 0));
          return query.cursor === undefined
            ? json(200, PAGES['first'])
            : { kind: 'held', ready, reply: json(200, PAGES['second']) };
        },
      });
      const hook = await withMap();
      choose(hook, WARD);
      await until(() => sheetOf(hook).offices.status === 'ready');
      act(() => {
        sheetOf(hook).offices.onEndReached();
      });
      await until(() => sheetOf(hook).offices.status === 'loadingMore');
      expect(cursors('d-fixture-ward')).toEqual([undefined, 'second']);
      choose(hook, OTHER);
      await until(() => sheetOf(hook).offices.status === 'end');
      answer();
      await tick(50);
      expect(sheetOf(hook).offices.items.map(({ office }) => office.id)).toEqual([WATER.id]);
    });

    it('a place with no office is empty, and stays so', async () => {
      useRoutes({ 'GET /v1/offices': json(200, officePage([], 0)) });
      const hook = await withMap();
      choose(hook, WARD);
      await until(() => sheetOf(hook).offices.status === 'end');
      await tick(2000);
      expect(sheetOf(hook).offices).toMatchObject({ items: [], status: 'end' });
      expect(cursors('d-fixture-ward')).toEqual([undefined]);
    });
  });

  it.each([
    { name: 'one press shows the whole list', count: 24, total: 24, more: 'all' },
    { name: 'the list is longer than one press shows', count: 45, total: 45, more: 'next' },
    { name: 'the list has fewer than were counted', count: 6, total: 5, more: 'next' },
    { name: 'the list does not say how long it is', count: 5, total: null, more: 'next' },
  ] as const)('offers to show all only what one press shows: $name', async (row) => {
    useRoutes({
      'GET /v1/map/places/d-fixture-county': json(200, {
        ...COUNTY_PLACE,
        total: row.count,
        groups: [{ level: 'county', count: row.count, approximate: 0, types: [] }],
      } satisfies MapPlace),
      'GET /v1/offices': ({ query }) =>
        query.place === undefined
          ? json(200, officePage([], 0))
          : json(200, {
              ...officePage([TREASURER, COMMISSION, WARD_3, SCHOOL], row.total),
              nextCursor: 'rest',
            }),
    });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onSelectionChange(COUNTY_SELECTION, 'press');
    });
    const county = (): ExplorePlaceGroup | undefined => dataOf(hook).map.sheet?.byLevel?.groups[0];
    await until(() => county()?.offices.length === 3);
    expect(county()).toMatchObject({ count: row.count, more: row.more });
  });

  it('a level whose count is older than its rows still shows them all, and reads a failed page again', async () => {
    let refused = 0;
    useRoutes({
      'GET /v1/map/places/d-fixture-county': json(200, {
        ...COUNTY_PLACE,
        total: 3,
        groups: [{ level: 'county', count: 3, approximate: 0, types: [] }],
      } satisfies MapPlace),
      'GET /v1/offices': ({ query }) => {
        if (query.place === undefined) return json(200, officePage([], 0));
        if (query.cursor === undefined) {
          const page = officePage([TREASURER, COMMISSION, WARD_3, SCHOOL], null);
          return json(200, { ...page, nextCursor: 'rest' });
        }
        refused += 1;
        return refused === 1 ? apiError(500, 'internal') : json(200, officePage([WATER], null));
      },
    });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onSelectionChange(COUNTY_SELECTION, 'press');
    });
    const county = (): ExplorePlaceGroup | undefined => dataOf(hook).map.sheet?.byLevel?.groups[0];
    await until(() => county()?.offices.length === 3);
    // Three are counted and four are read: the fourth and what follows are one press away, and no
    // number is promised.
    expect(county()).toMatchObject({ count: 4, more: 'next', moreFailed: false });
    act(() => {
      county()?.onMore();
    });
    await until(() => county()?.moreFailed === true);
    expect(county()).toMatchObject({ failed: false, loading: false, more: 'next' });
    expect(county()?.offices).toHaveLength(4);
    act(() => {
      county()?.onRetry();
    });
    await until(() => county()?.offices.length === 5);
    expect(county()).toMatchObject({ count: 5, more: null, moreFailed: false });
    const asked = requests('GET', '/v1/offices').filter(({ query }) => query.place !== undefined);
    expect(asked.map(({ query }) => query.cursor)).toEqual([undefined, 'rest', 'rest']);
  });

  it('hovering a sheet row highlights its district', async () => {
    useRoutes({ 'GET /v1/offices': json(200, officePage([WATER, TREASURER], 2)) });
    const hook = await withMap();
    act(() => {
      propsOf(hook).onSelectionChange(
        {
          kind: 'district',
          districtId: 'd-fixture-county',
          tileId: 9,
          level: 'county',
          districtKind: null,
          name: null,
          officeCount: 2,
          outline: null,
        },
        'press',
      );
    });
    await until(() => dataOf(hook).map.sheet?.offices.items.length === 2);
    act(() => {
      dataOf(hook).map.sheet?.onHoverOffice(TREASURER.id);
    });
    expect(propsOf(hook).highlight).toEqual({
      tileId: TREASURER.district.tileId,
      level: 'county',
    });
    expect(dataOf(hook).map.sheet?.place?.position).toBe(2);
    // The water district is special: the map highlights it when the special level is shown.
    act(() => {
      dataOf(hook).map.sheet?.onHoverOffice(WATER.id);
    });
    expect(propsOf(hook).highlight).toEqual({ tileId: WATER.district.tileId, level: 'special' });
    expect(dataOf(hook).map.sheet?.place?.position).toBe(1);
    act(() => {
      dataOf(hook).map.sheet?.onHoverOffice(null);
    });
    expect(propsOf(hook).highlight).toBeNull();
  });

  it('preloads the map in grid mode', async () => {
    const grid = await loaded();
    expect(mapFake.calls.filter((call) => call.op === 'preload')).toHaveLength(1);
    grid.unmount();
    mapFake.reset();
    await loaded({ view: 'map' });
    expect(mapFake.calls.filter((call) => call.op === 'preload')).toEqual([]);
  });

  it('reports the map as unsupported for the rest of the visit', async () => {
    const hook = await withMap();
    expect(dataOf(hook).map.status).toBe('loading');
    act(() => {
      propsOf(hook).onStateChange('ready');
    });
    expect(dataOf(hook).map.status).toBe('ready');
    act(() => {
      propsOf(hook).onStateChange('unsupported');
    });
    act(() => {
      propsOf(hook).onStateChange('ready');
    });
    expect(dataOf(hook).map.status).toBe('unsupported');
  });

  it('reports a failed map resource and retries it', async () => {
    let failing = true;
    useRoutes({
      'GET /v1/map/meta': (): StubReply =>
        failing ? apiError(503, 'unavailable') : json(200, FIXTURE_MAP_META),
    });
    const hook = await loaded();
    await until(() => dataOf(hook).map.status === 'error');
    expect(dataOf(hook).map.props).toBeNull();
    failing = false;
    act(() => {
      dataOf(hook).map.onRetry();
    });
    await until(() => dataOf(hook).map.props !== null);
    expect(dataOf(hook).map.status).toBe('loading');
  });

  it('ready, stale and offline', async () => {
    const hook = await loaded();
    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });
    hook.unmount();

    queryClientFake.reset();
    act(() => {
      queryClientFake.setOnline(false);
    });
    const offline = mount();
    await tick(10);
    expect(offline.result.current.status).toBe('offline');
  });

  it('shows the error of a failed grid', async () => {
    useRoutes({ 'GET /v1/explore': apiError(500, 'internal') });
    const hook = mount();
    await until(() => hook.result.current.status === 'error');
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
  });

  it('takes the slash request when Explore gains focus', async () => {
    requestSearchFocus();
    const hook = await loaded();
    expect(dataOf(hook).search.focusSeq).toBe(1);
    expect(takeSearchFocusRequest()).toBe(false);

    act(() => {
      setScreenFocused(false);
    });
    requestSearchFocus();
    act(() => {
      setScreenFocused(true);
    });
    expect(dataOf(hook).search.focusSeq).toBe(2);

    act(() => {
      setScreenFocused(false);
    });
    act(() => {
      setScreenFocused(true);
    });
    expect(dataOf(hook).search.focusSeq).toBe(2);

    // A request made while Explore stays in front waits for the next time it gains focus.
    requestSearchFocus();
    await tick(10);
    expect(dataOf(hook).search.focusSeq).toBe(2);
    act(() => {
      setScreenFocused(false);
    });
    act(() => {
      setScreenFocused(true);
    });
    expect(dataOf(hook).search.focusSeq).toBe(3);
  });

  it('takes a slash request made while Explore is loading as soon as the search field is there', async () => {
    const hook = mount();
    expect(hook.result.current.status).toBe('loading');
    requestSearchFocus();
    await until(() => hook.result.current.status === 'ready');
    expect(dataOf(hook).search.focusSeq).toBe(1);
    expect(takeSearchFocusRequest()).toBe(false);
  });

  it('follow from search is optimistic', async () => {
    const bell = fixtureUser({ id: FIXTURE_BELL_ID, handle: 'test_bell', name: 'Bell Fixture' });
    const followPath = `/v1/users/${bell.id}/follow`;
    let followedOnServer = false;
    useRoutes({
      'GET /v1/search': () =>
        json(200, {
          searchId: null,
          intent: 'name',
          powers: [],
          items: [
            { kind: 'office', office: WARD_3, via: 'name', powerId: null },
            { kind: 'user', user: { ...bell, viewer: { following: followedOnServer } } },
          ],
        } satisfies SearchResult),
      [`POST ${followPath}`]: () => {
        followedOnServer = true;
        return json(200, { following: true, followerCount: 1 });
      },
    });
    // The follow is held until released; every other request goes straight through.
    const stubbed = globalThis.fetch;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(followPath)) await gate;
      return stubbed(input, init);
    });

    const hook = await loaded();
    act(() => {
      dataOf(hook).search.onQueryChange('test_b');
    });
    await tick(300);
    await until(() => dataOf(hook).search.users.length === 1);
    const [row] = dataOf(hook).search.users;
    expect(row?.href).toBe('/u/test_bell');
    expect(row?.user.viewer.following).toBe(false);

    act(() => {
      row?.onToggleFollow?.();
    });
    await tick(5);
    // The row flips before the server answers.
    expect(requests('POST', followPath)).toEqual([]);
    expect(dataOf(hook).search.users[0]?.user.viewer.following).toBe(true);

    release();
    await until(() => requests('POST', followPath).length === 1);
    await tick(5);
    expect(dataOf(hook).search.users[0]?.user.viewer.following).toBe(true);
    // The text stays in the search's own query; the follow carries none of it.
    expect(JSON.stringify(requests('POST', followPath))).not.toContain('test_b');
  });
});
