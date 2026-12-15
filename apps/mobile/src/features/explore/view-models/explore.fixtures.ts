import { selectionForOffice } from '../map/office-selection';
// SCR-explore: one view-model per state of the screen, for the screen registry and the design
// review. Every office is an invented "Fixture" office of the state ZZ; a fixture that draws the map
// carries a sentinel tile version, and the dev wrapper draws the running stack's map in its place.
import type { Issue, OfficeSummary, PostView, UserSummary } from '@citizenrun/shared';

import { FIXTURE_USER_ID, noop } from '@/lib/view-models/__fixtures__/common';
import {
  FIXTURE_BELL_ID,
  FIXTURE_CRUZ_PERSON_ID,
  fixturePhotoMedia,
  fixturePost,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { buildUserEntry } from '@/lib/view-models/user-href';

import type { MapSelection } from '../map/office-map.types';

import { FIXTURE_EXPLORE_OFFICES, FIXTURE_UNKNOWN_OFFICE } from './__fixtures__/explore-offices';
import { officeEntryOf } from './explore.build';
import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type {
  ExploreCell,
  ExploreMap,
  ExploreMapSheet,
  ExploreReadyData,
  ExploreSearch,
  ExploreViewModel,
} from './explore.types';
import {
  FIXTURE_BROKEN_MAP_META,
  FIXTURE_LIVE_COVERAGE,
  FIXTURE_LIVE_MAP_META,
} from './live-map-sentinels';

type Ready = Extract<ExploreViewModel, { status: 'ready' }>;
type MapProps = NonNullable<ExploreMap['props']>;
type NearMeFailure = ExploreMap['nearMe']['failure'];

// The 19 issues in their order; written out here, since fixture files are not shared across features.
const ISSUES: readonly Issue[] = [
  { id: 'rent-housing', name: 'Rent and housing costs', icon: 'rent-housing', sort: 1 },
  { id: 'utility-bills', name: 'Power and utility bills', icon: 'utility-bills', sort: 2 },
  { id: 'data-centers-ai', name: 'Data centers and AI', icon: 'data-centers-ai', sort: 3 },
  { id: 'climate', name: 'Climate', icon: 'climate', sort: 4 },
  {
    id: 'corporate-subsidies',
    name: 'Corporate tax breaks and subsidies',
    icon: 'corporate-subsidies',
    sort: 5,
  },
  {
    id: 'property-taxes',
    name: 'Property taxes and fair assessment',
    icon: 'property-taxes',
    sort: 6,
  },
  { id: 'wages-workers', name: 'Wages and worker power', icon: 'wages-workers', sort: 7 },
  {
    id: 'policing-justice',
    name: 'Policing, prosecution and jails',
    icon: 'policing-justice',
    sort: 8,
  },
  { id: 'healthcare', name: 'Healthcare costs and access', icon: 'healthcare', sort: 9 },
  { id: 'medicare-for-all', name: 'Medicare for All', icon: 'medicare-for-all', sort: 10 },
  { id: 'schools', name: 'Schools', icon: 'schools', sort: 11 },
  { id: 'water-land', name: 'Water, land and environment', icon: 'water-land', sort: 12 },
  { id: 'transit', name: 'Transit', icon: 'transit', sort: 13 },
  { id: 'voting-access', name: 'Elections and voting access', icon: 'voting-access', sort: 14 },
  { id: 'money-in-politics', name: 'Money in politics', icon: 'money-in-politics', sort: 15 },
  { id: 'nominations', name: 'Who gets nominated, up to Congress', icon: 'nominations', sort: 16 },
  { id: 'public-money', name: 'Public money and divestment', icon: 'public-money', sort: 17 },
  { id: 'defund-israel', name: 'Defunding Israel', icon: 'defund-israel', sort: 18 },
  {
    id: 'foreign-wars',
    name: 'Foreign wars and military spending',
    icon: 'foreign-wars',
    sort: 19,
  },
];

const VIEWER_ISSUE_IDS: readonly string[] = ['rent-housing', 'climate', 'schools'];

/** Run, Follow and Bookmark do nothing in a fixture. */
const NO_TOGGLES = { setFollowing: noop, setBookmarked: noop };

function entryOf(office: OfficeSummary): OfficeEntry {
  return officeEntryOf(office, NO_TOGGLES, noop);
}

function cellsOf(offices: readonly OfficeSummary[]): ExploreCell[] {
  return offices.map((office) => ({ kind: 'office', office: entryOf(office) }));
}

/** An invented post by Ames Fixture with one media item; `n` picks its id and its test pattern. */
function post(n: number, video = false): PostView {
  return fixturePost({
    id: `01890000-0000-7000-8000-${String(1800 + n).padStart(12, '0')}`,
    media: [video ? fixtureVideoMedia() : fixturePhotoMedia(n)],
  });
}

function postCell(value: PostView): ExploreCell {
  return { kind: 'post', post: value, href: `/p/${value.id}` };
}

/**
 * The order of the mixed grid with no candidates: five offices, then a post, the candidate's slot
 * going to an office; once the offices run out, the posts.
 */
function mixed(offices: readonly OfficeSummary[], posts: readonly PostView[]): ExploreCell[] {
  const cells: ExploreCell[] = [];
  let o = 0;
  let p = 0;
  for (let slot = 0; o < offices.length || p < posts.length; slot = (slot + 1) % 6) {
    const office = offices[o];
    const next = posts[p];
    if (office !== undefined && (slot < 5 || next === undefined)) {
      cells.push({ kind: 'office', office: entryOf(office) });
      o += 1;
    } else if (next !== undefined) {
      cells.push(postCell(next));
      p += 1;
    }
  }
  return cells;
}

/** Three posts for the mixed grid, the second a clip drawn by its poster. */
const GRID_POSTS: readonly PostView[] = [post(1), post(2, true), post(3)];

/** Six posts for the grid of offices and posts. */
const MORE_POSTS: readonly PostView[] = [1, 2, 3, 4, 5, 6].map((n) => post(10 + n, n === 3));

/** The accounts of a search: one followed, one who owns a person, and the viewer (fixtureMe). */
const ACCOUNTS: readonly UserSummary[] = [
  fixtureUser({
    id: FIXTURE_BELL_ID,
    handle: 'test_bell',
    name: 'Bell Fixture',
    viewer: { following: true },
  }),
  fixtureUser({
    id: '01890000-0000-7000-8000-000000001853',
    handle: 'test_cruz',
    name: 'Cruz Fixture',
    avatar: null,
    claimedPerson: { id: FIXTURE_CRUZ_PERSON_ID, slug: 'cruz-fixture' },
  }),
  fixtureUser({
    id: FIXTURE_USER_ID,
    handle: 'test_fixture',
    name: 'Fixture Person',
    avatar: null,
  }),
];

/** The six offices with an Ease score, highest first: the grid sorted by Ease. */
const BY_EASE: readonly OfficeSummary[] = FIXTURE_EXPLORE_OFFICES.filter(
  (office) => office.ease !== null,
).sort((a, b) => (b.ease ?? 0) - (a.ease ?? 0));

/** A state's public outer box at a zoom that shows county districts. */
const STATE_BOX: MapProps['sessionViewport'] = {
  bounds: [-84.33, 33.84, -75.46, 36.59],
  zoom: 6.5,
  area: 'lower48',
};

const MAP_PROPS: MapProps = {
  meta: FIXTURE_LIVE_MAP_META,
  coverage: FIXTURE_LIVE_COVERAGE,
  issues: ISSUES,
  officeTypes: [],
  viewerIssueIds: VIEWER_ISSUE_IDS,
  viewerDistricts: [],
  homeBounds: null,
  sessionViewport: STATE_BOX,
  level: 'county',
  colorBy: { issueId: null, metric: 'opportunity' },
  selection: null,
  highlight: null,
  cameraRequest: null,
  isOffline: false,
  firstOpenSequence: false,
  onLevelChange: noop,
  onMetricChange: noop,
  onSelectionChange: noop,
  onNearMe: noop,
  onViewportChange: noop,
  onStateChange: noop,
  onRetry: noop,
};

const MAP: ExploreMap = {
  clearedSeq: 0,
  status: 'ready',
  props: MAP_PROPS,
  sheet: null,
  nearMe: { status: 'idle', failure: null },
  onRetry: noop,
};

const SEARCH: ExploreSearch = {
  active: false,
  focusSeq: 0,
  status: 'idle',
  places: [],
  offices: [],
  users: [],
  onQueryChange: noop,
  onFocusChange: noop,
  onSelectPlace: noop,
  onOpenOffice: noop,
  onClose: noop,
};

const GRID_DATA: ExploreReadyData = {
  mode: 'grid',
  issues: ISSUES,
  viewerIssueIds: VIEWER_ISSUE_IDS,
  selectedIssueId: null,
  filters: DEFAULT_EXPLORE_FILTERS,
  activeFilterCount: 0,
  grid: {
    items: cellsOf(FIXTURE_EXPLORE_OFFICES),
    status: 'ready',
    onEndReached: noop,
    onRetryMore: noop,
    source: 'mix',
  },
  total: null,
  pendingTotal: null,
  onPendingFiltersChange: noop,
  filtersOpen: false,
  onOpenFilters: noop,
  onCloseFilters: noop,
  search: SEARCH,
  map: MAP,
  hasLocation: true,
  setLocationHref: '/settings/location',
  onModeChange: noop,
  onSelectIssue: noop,
  onApplyFilters: noop,
  onClearFilters: noop,
  onRefresh: noop,
};

function ready(data: ExploreReadyData): Ready {
  return { status: 'ready', data, refreshing: false, stale: false };
}

/** The map mode with the map's view-model changed as given. */
function mapData(map: Partial<ExploreMap>): ExploreReadyData {
  return { ...GRID_DATA, mode: 'map', map: { ...MAP, ...map } };
}

/** The map mode with the map's props changed as given. */
function mapPropsData(props: Partial<MapProps>, map: Partial<ExploreMap> = {}): ExploreReadyData {
  return mapData({ ...map, props: { ...MAP_PROPS, ...props } });
}

/** The county the selected fixtures open: the district of the reference card's office. */
const SELECTION: MapSelection = {
  kind: 'district',
  districtId: '01890000-0000-7000-8000-000000000421',
  tileId: 4001,
  level: 'county',
  name: 'Fixture County',
  officeCount: 6,
  outline: null,
};

const SHEET: ExploreMapSheet = {
  place: { name: 'Fixture County', officeCount: 6, position: 1, of: 6 },
  offices: {
    items: FIXTURE_EXPLORE_OFFICES.slice(0, 6).map(entryOf),
    status: 'end',
    onEndReached: noop,
    onRetryMore: noop,
  },
  errorCode: null,
  onSwipePlace: noop,
  onHoverOffice: noop,
  onClose: noop,
};

/** A county selected, with its sheet changed as given. */
function selectedData(sheet: Partial<ExploreMapSheet> = {}): ExploreReadyData {
  return mapPropsData({ selection: SELECTION }, { sheet: { ...SHEET, ...sheet } });
}

const NO_ROWS: ExploreMapSheet['offices'] = { ...SHEET.offices, items: [], status: 'end' };

function nearMeData(failure: NearMeFailure): ExploreReadyData {
  return mapData({ nearMe: { status: 'idle', failure } });
}

/** The same office four times under distinct ids: every figure not known yet. */
const ALL_UNKNOWN: readonly OfficeSummary[] = [1, 2, 3, 4].map((n) => ({
  ...FIXTURE_UNKNOWN_OFFICE,
  id: `01890000-0000-7000-8000-00000000048${String(n)}`,
  slug: `${FIXTURE_UNKNOWN_OFFICE.slug}-${String(n)}`,
}));

function searchData(search: Partial<ExploreSearch>): ExploreReadyData {
  return { ...GRID_DATA, search: { ...SEARCH, active: true, ...search } };
}

export const exploreLoading = { status: 'loading' } satisfies ExploreViewModel;

export const exploreGrid = ready({
  ...GRID_DATA,
  grid: { ...GRID_DATA.grid, items: mixed(FIXTURE_EXPLORE_OFFICES, GRID_POSTS) },
}) satisfies ExploreViewModel;

export const exploreGridPosts = ready({
  ...GRID_DATA,
  grid: { ...GRID_DATA.grid, items: mixed(FIXTURE_EXPLORE_OFFICES.slice(0, 6), MORE_POSTS) },
}) satisfies ExploreViewModel;

export const exploreGridFiltered = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, sort: 'ease', minPayCents: 4000000 },
  activeFilterCount: 2,
  grid: { ...GRID_DATA.grid, items: cellsOf(BY_EASE.slice(0, 5)), source: 'offices' },
  total: 38,
}) satisfies ExploreViewModel;

export const exploreNoResults = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, sort: 'ease', minPayCents: 8000000, fitsDayJob: true },
  activeFilterCount: 3,
  grid: { ...GRID_DATA.grid, items: [], status: 'end', source: 'offices' },
  total: 0,
}) satisfies ExploreViewModel;

export const exploreLocationOff = ready({
  ...GRID_DATA,
  hasLocation: false,
}) satisfies ExploreViewModel;

export const exploreMapLoading = ready(
  mapData({ status: 'loading', props: null }),
) satisfies ExploreViewModel;

export const exploreMap = ready(mapData({})) satisfies ExploreViewModel;

export const exploreMapSelected = ready(selectedData()) satisfies ExploreViewModel;

export const exploreMapSheetLoading = ready(
  selectedData({ offices: { ...NO_ROWS, status: 'loading' } }),
) satisfies ExploreViewModel;

export const exploreMapSheetEmpty = ready(
  selectedData({ offices: NO_ROWS, errorCode: null }),
) satisfies ExploreViewModel;

export const exploreMapSheetTooLarge = ready(
  selectedData({ offices: NO_ROWS, errorCode: 'area_too_large' }),
) satisfies ExploreViewModel;

export const exploreMapOffline = ready(
  mapPropsData({ isOffline: true }),
) satisfies ExploreViewModel;

export const exploreMapZoomIn = ready(
  mapPropsData({ level: 'local', sessionViewport: { ...STATE_BOX, zoom: 5 } }),
) satisfies ExploreViewModel;

export const exploreMapUnsupported = ready({
  ...GRID_DATA,
  map: { ...MAP, status: 'unsupported', props: null },
}) satisfies ExploreViewModel;

export const exploreMapError = ready(
  mapPropsData({ meta: FIXTURE_BROKEN_MAP_META }),
) satisfies ExploreViewModel;

export const exploreNearMeDenied = ready(nearMeData('denied')) satisfies ExploreViewModel;

export const exploreNearMeBlocked = ready(nearMeData('blocked')) satisfies ExploreViewModel;

export const exploreNearMeServicesOff = ready(
  nearMeData('services_off'),
) satisfies ExploreViewModel;

export const exploreNearMeFailed = ready(nearMeData('failed')) satisfies ExploreViewModel;

export const exploreNearMeOutside = ready(nearMeData('outside_us')) satisfies ExploreViewModel;

export const exploreNearMeNotCovered = ready(nearMeData('not_covered')) satisfies ExploreViewModel;

export const exploreSearch = ready(
  searchData({
    status: 'ready',
    places: [
      { id: 'p0', label: 'Fixture City, ZZ', kind: 'city' },
      { id: 'p1', label: 'Fixture County, ZZ', kind: 'county' },
    ],
    offices: FIXTURE_EXPLORE_OFFICES.slice(0, 4).map(entryOf),
  }),
) satisfies ExploreViewModel;

export const exploreSearchAccounts = ready(
  searchData({
    status: 'ready',
    offices: FIXTURE_EXPLORE_OFFICES.slice(0, 2).map(entryOf),
    users: ACCOUNTS.map((user) =>
      buildUserEntry(user, { viewerId: FIXTURE_USER_ID, onToggleFollow: noop }),
    ),
  }),
) satisfies ExploreViewModel;

export const exploreSearchEmpty = ready(searchData({ status: 'ready' })) satisfies ExploreViewModel;

export const exploreSearchLoading = ready(
  searchData({ status: 'loading' }),
) satisfies ExploreViewModel;

export const exploreFiltersOpen = ready({
  ...GRID_DATA,
  filtersOpen: true,
  pendingTotal: 38,
}) satisfies ExploreViewModel;

export const exploreAllUnknown = ready({
  ...GRID_DATA,
  grid: { ...GRID_DATA.grid, items: cellsOf(ALL_UNKNOWN) },
}) satisfies ExploreViewModel;

export const exploreError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies ExploreViewModel;

export const exploreOffline = { status: 'offline', onRetry: noop } satisfies ExploreViewModel;

export const exploreStale = { ...exploreGrid, stale: true } satisfies ExploreViewModel;

const [linkedOffice] = FIXTURE_EXPLORE_OFFICES;
if (!linkedOffice) throw new Error('Missing county fixture');
const linked = selectionForOffice(linkedOffice, 1);
export const exploreMapOpenedOnOffice = ready(
  mapPropsData(
    {
      level: linked.level ?? 'county',
      selection: linked.selection,
      cameraRequest: linked.cameraRequest,
    },
    { sheet: SHEET },
  ),
);
export const exploreMapClearedFromOffice = ready(
  mapPropsData(
    { level: linked.level ?? 'county', selection: null, cameraRequest: linked.cameraRequest },
    { clearedSeq: 1 },
  ),
);
