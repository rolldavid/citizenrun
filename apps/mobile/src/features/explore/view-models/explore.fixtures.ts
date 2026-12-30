import { selectionForOffice } from '../map/office-selection';
// SCR-explore: one view-model per state of the screen, for the screen registry and the design
// review. Every office is an invented "Fixture" office of the state ZZ; a fixture that draws the map
// carries a sentinel tile version, and the dev wrapper draws the running stack's map in its place.
import type {
  CandidacyView,
  Issue,
  OfficeRef,
  OfficeSummary,
  PersonSummary,
  PostView,
  UserSummary,
  ZipPlace,
} from '@citizenrun/shared';

import { FIXTURE_USER_ID, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_BELL_ID,
  FIXTURE_CRUZ_PERSON_ID,
  fixturePhotoMedia,
  fixturePost,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';
import type { OfficeEntry, PersonOffice } from '@/lib/view-models/common.types';
import { buildUserEntry } from '@/lib/view-models/user-href';

import type { MapSelection } from '../map/office-map.types';

import { FIXTURE_EXPLORE_OFFICES, FIXTURE_UNKNOWN_OFFICE } from './__fixtures__/explore-offices';
import { officeEntryOf } from './explore.build';
import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type {
  ExploreCell,
  ExploreMap,
  ExploreMapSheet,
  ExplorePlace,
  ExplorePlaceGroup,
  ExploreReadyData,
  ExploreSearch,
  ExploreSort,
  ExploreViewModel,
  ExploreVisitor,
  FoundPerson,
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

/** The candidate cells of the mixed grid. */
type CandidateCell = Extract<ExploreCell, { kind: 'candidate' }>;

/**
 * The order of the mixed grid: four offices, a candidate, then a post. A slot whose list has run out
 * goes to the next office; once the offices run out, to the candidates, then the posts.
 */
function mixed(
  offices: readonly OfficeSummary[],
  posts: readonly PostView[],
  candidates: readonly CandidateCell[] = [],
): ExploreCell[] {
  const cells: ExploreCell[] = [];
  let o = 0;
  let c = 0;
  let p = 0;
  const left = (): boolean => o < offices.length || c < candidates.length || p < posts.length;
  for (let slot = 0; left(); slot = (slot + 1) % 6) {
    const office = offices[o];
    const candidate = candidates[c];
    const next = posts[p];
    if (slot === 4 && candidate !== undefined) {
      cells.push(candidate);
      c += 1;
    } else if (slot === 5 && next !== undefined) {
      cells.push(postCell(next));
      p += 1;
    } else if (office !== undefined) {
      cells.push({ kind: 'office', office: entryOf(office) });
      o += 1;
    } else if (candidate !== undefined) {
      cells.push(candidate);
      c += 1;
    } else if (next !== undefined) {
      cells.push(postCell(next));
      p += 1;
    }
  }
  return cells;
}

// The filed candidates: invented people, the same as the office page's, defined again here since
// fixture files are not shared across features.

const FILINGS_URL = 'https://example.test/filings';

function candidatePerson(name: string, id: string, claimed: boolean): PersonSummary {
  return {
    id,
    slug: name.toLowerCase().replaceAll(' ', '-'),
    name,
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
    claimed,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

const LEE = candidatePerson('Fixture Candidate Lee', '01890000-0000-7000-8000-000000001901', true);
const ORTIZ = candidatePerson(
  'Fixture Candidate Ortiz',
  '01890000-0000-7000-8000-000000001902',
  false,
);

function candidacyOf(
  id: string,
  person: PersonSummary,
  office: OfficeSummary,
  history: CandidacyView['statusHistory'],
): CandidacyView {
  const last = history.at(-1);
  if (last === undefined) throw new Error('A candidacy has at least one status');
  return {
    id,
    person,
    office: {
      id: office.id,
      slug: office.slug,
      title: office.title,
      state: office.state,
      jurisdictionName: office.jurisdiction.name,
      retiredAt: null,
    },
    electionId: office.nextElection?.id ?? '01890000-0000-7000-8000-000000001920',
    electionDate: office.nextElection?.electionDate ?? '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: person.partyLabel,
    status: last.status,
    statusHistory: history,
    filedOn: history[0]?.on ?? null,
    sourceUrl: FILINGS_URL,
    campaignLinks: [],
  };
}

const [LEE_OFFICE, ORTIZ_OFFICE] = FIXTURE_EXPLORE_OFFICES;
if (LEE_OFFICE === undefined || ORTIZ_OFFICE === undefined) {
  throw new Error('Missing fixture offices');
}

function candidateCell(candidacy: CandidacyView, office: OfficeSummary): CandidateCell {
  return { kind: 'candidate', candidacy, office, href: `/c/${candidacy.person.slug}` };
}

const LEE_CANDIDACY = candidacyOf('01890000-0000-7000-8000-000000001911', LEE, LEE_OFFICE, [
  { status: 'filed', on: '2027-03-02', dayKnown: true, sourceUrl: FILINGS_URL },
]);
const ORTIZ_CANDIDACY = candidacyOf('01890000-0000-7000-8000-000000001912', ORTIZ, ORTIZ_OFFICE, [
  { status: 'filed', on: '2027-02-20', dayKnown: true, sourceUrl: FILINGS_URL },
  { status: 'qualified', on: '2027-03-01', dayKnown: false, sourceUrl: FILINGS_URL },
]);

/** Lee's and Ortiz's cells, in the grid's order. */
const CANDIDATES: readonly CandidateCell[] = [
  candidateCell(LEE_CANDIDACY, LEE_OFFICE),
  candidateCell(ORTIZ_CANDIDACY, ORTIZ_OFFICE),
];

/** Lee's cell with nothing known of the office's issues and dates, nor of the filing date. */
const CANDIDATES_UNKNOWN: readonly CandidateCell[] = [
  candidateCell(
    {
      ...LEE_CANDIDACY,
      statusHistory: LEE_CANDIDACY.statusHistory.map((entry) => ({ ...entry, dayKnown: false })),
      filedOn: null,
    },
    {
      ...LEE_OFFICE,
      headlineIssueId: null,
      issues: [],
      filingDeadline: null,
      filingStatus: 'dates_not_known',
    },
  ),
  candidateCell(ORTIZ_CANDIDACY, ORTIZ_OFFICE),
];

/** A People row: the person's page; Follow does nothing in a fixture. */
function foundPerson(person: PersonSummary, office?: PersonOffice): FoundPerson {
  return { person, href: `/c/${person.slug}`, onToggleFollow: noop, office: office ?? null };
}

function officeRefOf({ id, slug, title, state, jurisdiction }: OfficeSummary): OfficeRef {
  return { id, slug, title, state, jurisdictionName: jurisdiction.name, retiredAt: null };
}

const [TREASURER, COUNCIL] = FIXTURE_EXPLORE_OFFICES;

/** The first holds an office, the second runs for one. */
const PEOPLE: readonly FoundPerson[] = [
  foundPerson(LEE, COUNCIL && { office: officeRefOf(COUNCIL), status: 'holds' }),
  foundPerson(ORTIZ, TREASURER && { office: officeRefOf(TREASURER), status: 'runs' }),
];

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

/** The offices with the value `read` gives, highest first: the grid as that sort orders it. */
function sortedBy(
  read: (office: OfficeSummary) => number | null,
  offices: readonly OfficeSummary[] = FIXTURE_EXPLORE_OFFICES,
): readonly OfficeSummary[] {
  return offices
    .filter((office) => read(office) !== null)
    .sort((a, b) => (read(b) ?? 0) - (read(a) ?? 0));
}

/** The grid in one of the orders, with nothing filtered. */
function sortedData(sort: ExploreSort, offices: readonly OfficeSummary[]): ExploreReadyData {
  return {
    ...GRID_DATA,
    filters: { ...DEFAULT_EXPLORE_FILTERS, sort },
    activeFilterCount: 0,
    grid: { ...GRID_DATA.grid, items: cellsOf(offices), source: 'offices' },
    total: offices.length,
  };
}

/** A state's public outer box at a zoom that shows county districts. */
const STATE_BOX: MapProps['sessionViewport'] = {
  bounds: [-84.33, 33.84, -75.46, 36.59],
  zoom: 6.5,
  area: 'lower48',
};

const MAP_PROPS: MapProps = {
  meta: FIXTURE_LIVE_MAP_META,
  coverage: FIXTURE_LIVE_COVERAGE,
  officeTypes: [],
  homeBounds: null,
  sessionViewport: STATE_BOX,
  filter: {
    issueId: null,
    level: null,
    minPayCents: null,
    fitsDayJob: false,
    maxHours: null,
    minEase: null,
    deadlineWithin: null,
    openSeat: false,
    voteWithin: null,
  },
  impactFilterSet: false,
  selection: null,
  highlight: null,
  cameraRequest: null,
  isOffline: false,
  firstOpenSequence: false,
  onLevelChange: noop,
  onSelectionChange: noop,
  onNearMe: noop,
  onViewportChange: noop,
  onCameraRequestEnd: noop,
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
  answeredText: null,
  places: [],
  offices: [],
  people: [],
  users: [],
  order: [],
  onQueryChange: noop,
  onFocusChange: noop,
  onSelectPlace: noop,
  onOpenOffice: noop,
  onRetry: noop,
  onClose: noop,
};

const GRID_DATA: ExploreReadyData = {
  mode: 'grid',
  issues: ISSUES,
  visitor: null,
  issuesFailed: false,
  onRetryIssues: noop,
  viewerIssueIds: VIEWER_ISSUE_IDS,
  hearts: { onToggle: noop, showsHint: false, failedIssueIds: [], onRetry: noop },
  selectedIssueId: null,
  filters: DEFAULT_EXPLORE_FILTERS,
  activeFilterCount: 0,
  onSelectSort: noop,
  grid: {
    items: cellsOf(FIXTURE_EXPLORE_OFFICES),
    status: 'ready',
    onEndReached: noop,
    onRetryMore: noop,
    source: 'mix',
    run: 0,
    errorCode: null,
    onScrolled: noop,
    updatesReady: false,
    isStandIn: false,
    state: null,
    onShowUpdated: noop,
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
  onSelectLevel: noop,
  onApplyFilters: noop,
  onClearFilters: noop,
  onRefresh: noop,
  onHoverCell: noop,
  markedCells: [],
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

/** The map mode with one level chosen, by the map's buttons or in Filters (D-1142). */
function levelData(
  level: ExplorePlaceGroup['level'],
  props: Partial<MapProps> = {},
  map: Partial<ExploreMap> = {},
): ExploreReadyData {
  const offices = FIXTURE_EXPLORE_OFFICES.filter((office) => office.level === level);
  return {
    ...mapPropsData({ filter: { ...MAP_PROPS.filter, level }, ...props }, map),
    filters: { ...DEFAULT_EXPLORE_FILTERS, level },
    activeFilterCount: 1,
    grid: {
      ...GRID_DATA.grid,
      items: cellsOf(offices),
      status: 'end',
      source: 'offices',
    },
    total: offices.length,
  };
}

/** The county the selected fixtures open: the district of the reference card's office. */
const SELECTION: MapSelection = {
  kind: 'district',
  districtId: '01890000-0000-7000-8000-000000000421',
  tileId: 4001,
  level: 'county',
  districtKind: 'county',
  name: 'Fixture County',
  officeCount: 6,
  outline: null,
};

const SHEET: ExploreMapSheet = {
  place: { name: 'Fixture County', officeCount: 6, position: 1, of: 6 },
  byLevel: null,
  filtered: false,
  byVote: false,
  sort: 'opportunity',
  level: null,
  onShowAllLevels: noop,
  offices: {
    items: FIXTURE_EXPLORE_OFFICES.slice(0, 6).map(entryOf),
    status: 'end',
    onEndReached: noop,
    onRetryMore: noop,
  },
  errorCode: null,
  onRetry: noop,
  onSwipePlace: noop,
  onHoverOffice: noop,
  onClose: noop,
};

/** One level's group of the county's panel: closed, with no row read. */
function groupOf(level: ExplorePlaceGroup['level'], count: number): ExplorePlaceGroup {
  return {
    level,
    count,
    approximate: 0,
    open: false,
    offices: [],
    loading: false,
    failed: false,
    moreFailed: false,
    more: null,
    onToggle: noop,
    onMore: noop,
    onRetry: noop,
  };
}

/**
 * The county's offices by level (D-1087): its own level first and open on its first three rows,
 * then the levels inside it, then the levels it lies in.
 */
const BY_LEVEL: ExplorePlace = {
  status: 'ready',
  errorCode: null,
  onRetry: noop,
  level: 'county',
  total: 19,
  complete: true,
  groups: [
    {
      ...groupOf('county', 6),
      open: true,
      offices: FIXTURE_EXPLORE_OFFICES.slice(0, 3).map(entryOf),
      more: 'all',
    },
    {
      ...groupOf('local', 2),
      open: true,
      offices: FIXTURE_EXPLORE_OFFICES.slice(3, 5).map(entryOf),
    },
    groupOf('special', 4),
    groupOf('state', 5),
    groupOf('federal', 2),
  ],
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
  grid: { ...GRID_DATA.grid, items: mixed(FIXTURE_EXPLORE_OFFICES, GRID_POSTS, CANDIDATES) },
}) satisfies ExploreViewModel;

export const exploreGridCandidateUnknown = ready({
  ...GRID_DATA,
  grid: {
    ...GRID_DATA.grid,
    items: mixed(FIXTURE_EXPLORE_OFFICES, GRID_POSTS, CANDIDATES_UNKNOWN),
  },
}) satisfies ExploreViewModel;

export const exploreGridPosts = ready({
  ...GRID_DATA,
  grid: { ...GRID_DATA.grid, items: mixed(FIXTURE_EXPLORE_OFFICES.slice(0, 6), MORE_POSTS) },
}) satisfies ExploreViewModel;

export const exploreGridFiltered = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, sort: 'ease', minPayCents: 4000000 },
  activeFilterCount: 1,
  grid: { ...GRID_DATA.grid, items: cellsOf(BY_EASE.slice(0, 5)), source: 'offices' },
  total: 38,
}) satisfies ExploreViewModel;

export const exploreNoResults = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, sort: 'ease', minPayCents: 8000000, fitsDayJob: true },
  activeFilterCount: 2,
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

export const exploreMapSelected = ready(
  selectedData({ byLevel: BY_LEVEL }),
) satisfies ExploreViewModel;

export const exploreMapSheetLoading = ready(
  selectedData({
    byLevel: { ...BY_LEVEL, status: 'loading', level: null, total: 0, groups: [] },
    offices: { ...NO_ROWS, status: 'loading' },
  }),
) satisfies ExploreViewModel;

// The filters leave the county no office: the panel says so, and the map shows no pin there.
export const exploreMapSheetEmpty = ready(
  selectedData({
    byLevel: { ...BY_LEVEL, total: 0, groups: [] },
    filtered: true,
    offices: NO_ROWS,
    errorCode: null,
  }),
) satisfies ExploreViewModel;

export const exploreMapSheetTooLarge = ready(
  selectedData({ offices: NO_ROWS, errorCode: 'area_too_large' }),
) satisfies ExploreViewModel;

/** The list's first page is read, and the next one did not come. */
export const exploreMapSheetMoreFailed = ready(
  selectedData({
    place: { name: 'Fixture School District', officeCount: 41, position: 1, of: 41 },
    offices: { ...SHEET.offices, status: 'moreFailed' },
    listTotal: 41,
  }),
) satisfies ExploreViewModel;

export const exploreMapOffline = ready(
  mapPropsData({ isOffline: true }),
) satisfies ExploreViewModel;

export const exploreMapZoomIn = ready(
  levelData('local', { sessionViewport: { ...STATE_BOX, zoom: 5 } }),
) satisfies ExploreViewModel;

/** State chosen: the map, its numbers, its pins and the list hold state offices alone. */
export const exploreLevelState = ready(levelData('state')) satisfies ExploreViewModel;

/** County chosen with a county open: its panel lists the county's own offices alone. */
export const exploreLevelCountySheet = ready(
  levelData(
    'county',
    { selection: SELECTION },
    {
      sheet: {
        ...SHEET,
        level: 'county',
        byLevel: { ...BY_LEVEL, total: 6, groups: BY_LEVEL.groups.slice(0, 1) },
      },
    },
  ),
) satisfies ExploreViewModel;

/** Special chosen where the place has no such office: the panel says so and offers every level. */
export const exploreLevelSheetEmpty = ready(
  levelData(
    'special',
    { selection: SELECTION },
    {
      sheet: {
        ...SHEET,
        level: 'special',
        byLevel: { ...BY_LEVEL, total: 0, groups: [] },
        offices: NO_ROWS,
      },
    },
  ),
) satisfies ExploreViewModel;

/** A level with no office in the list: it says so and offers every level. */
export const exploreLevelEmpty = ready({
  ...levelData('special'),
  mode: 'grid',
  grid: { ...GRID_DATA.grid, items: [], status: 'end', source: 'offices' },
  total: 0,
}) satisfies ExploreViewModel;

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
    people: PEOPLE,
  }),
) satisfies ExploreViewModel;

export const exploreSearchPeopleOnly = ready(
  searchData({ status: 'ready', people: PEOPLE }),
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

// exploreGrid with every name, caption and figure at its longest.

/** A figure at its longest where the office has one; a value not known stays not known. */
function longFigure(value: number | null, long: number): number | null {
  return value === null ? null : long;
}

/** The office with every name and figure a card draws of it at its longest. */
function longOffice(office: OfficeSummary): OfficeSummary {
  return {
    ...office,
    title: LONG_TEXT.officeTitle,
    jurisdiction: { ...office.jurisdiction, name: LONG_TEXT.placeName },
    district: { ...office.district, name: LONG_TEXT.placeName },
    payAnnualCents: longFigure(office.payAnnualCents, LONG_NUMBERS.moneyCents),
    payAmountCents: longFigure(office.payAmountCents, LONG_NUMBERS.moneyCents),
    payMaxCents: longFigure(office.payMaxCents, LONG_NUMBERS.moneyCents),
    payMaxAnnualCents: longFigure(office.payMaxAnnualCents, LONG_NUMBERS.moneyCents),
    paySort: {
      ...office.paySort,
      cents: longFigure(office.paySort.cents, LONG_NUMBERS.moneyCents),
    },
    filingFeeCents: longFigure(office.filingFeeCents, LONG_NUMBERS.moneyCents),
    costToRunCents: longFigure(office.costToRunCents, LONG_NUMBERS.moneyCents),
    votesToWin: longFigure(office.votesToWin, LONG_NUMBERS.votes),
    votesLow: longFigure(office.votesLow, LONG_NUMBERS.votes),
    votesHigh: longFigure(office.votesHigh, LONG_NUMBERS.votes),
  };
}

/** The user with a name and a handle at their limits. */
function longUser(user: UserSummary): UserSummary {
  return { ...user, name: LONG_TEXT.personName, handle: LONG_TEXT.handle };
}

/** The post with its author, caption and counts at their longest. */
function longPost(value: PostView): PostView {
  return {
    ...value,
    author: longUser(value.author),
    caption: LONG_TEXT.caption,
    counts: {
      likes: LONG_NUMBERS.count,
      comments: LONG_NUMBERS.count,
      reposts: LONG_NUMBERS.count,
    },
  };
}

function longCandidate(cell: CandidateCell): CandidateCell {
  const { candidacy } = cell;
  return {
    ...cell,
    office: longOffice(cell.office),
    candidacy: {
      ...candidacy,
      person: { ...candidacy.person, name: LONG_TEXT.personName },
      office: {
        ...candidacy.office,
        title: LONG_TEXT.officeTitle,
        jurisdictionName: LONG_TEXT.placeName,
      },
    },
  };
}

export const exploreLongText = ready({
  ...GRID_DATA,
  grid: {
    ...GRID_DATA.grid,
    items: mixed(
      FIXTURE_EXPLORE_OFFICES.map(longOffice),
      GRID_POSTS.map(longPost),
      CANDIDATES.map(longCandidate),
    ),
  },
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
      selection: linked.selection,
      cameraRequest: linked.cameraRequest,
    },
    { sheet: SHEET },
  ),
);
export const exploreMapClearedFromOffice = ready(
  mapPropsData({ selection: null, cameraRequest: linked.cameraRequest }, { clearedSeq: 1 }),
);

// Three of the orders of the sort menu: each orders the office list by its score.
export const exploreSortEasiest = ready(
  sortedData(
    'ease',
    sortedBy((office) => office.ease),
  ),
) satisfies ExploreViewModel;

export const exploreSortImpact = ready(
  sortedData(
    'impact',
    sortedBy((office) => office.impact),
  ),
) satisfies ExploreViewModel;

/** An office with the pay the pay sort reads (L-pay-rank): its annual pay, else its yearly maximum. */
function withPaySort(office: OfficeSummary): OfficeSummary {
  if (office.paySort.cents !== null) return office;
  if (office.payAnnualCents !== null) {
    return { ...office, paySort: { cents: office.payAnnualCents, basis: 'annual' } };
  }
  if (office.payMaxAnnualCents !== null) {
    return { ...office, paySort: { cents: office.payMaxAnnualCents, basis: 'up_to' } };
  }
  return office;
}

export const exploreSortPay = ready(
  sortedData(
    'pay',
    sortedBy((office) => office.paySort.cents, FIXTURE_EXPLORE_OFFICES.map(withPaySort)),
  ),
) satisfies ExploreViewModel;

/** Offices whose value is known, the largest first, then the offices of which it is not known. */
function knownFirst(
  read: (office: OfficeSummary) => number | null,
  offices: readonly OfficeSummary[],
): readonly OfficeSummary[] {
  return [...sortedBy(read, offices), ...offices.filter((office) => read(office) === null)];
}

const HOURLY_WEEKS = 52;

/** The pay over a four-year term and by the hour, where the yearly pay is known. */
function withPayRates(office: OfficeSummary): OfficeSummary {
  const { payAnnualCents: annual, hoursPerWeek: hours } = office;
  return {
    ...office,
    termPayCents: annual === null ? null : annual * 4,
    effectiveHourlyCents:
      annual === null || annual === 0 || hours === null
        ? null
        : Math.round(annual / (hours * HOURLY_WEEKS)),
  };
}

// The other orders, with the offices of which the value is not known at the end.
const PAID_OFFICES = FIXTURE_EXPLORE_OFFICES.map(withPayRates);
export const exploreSortPayTerm = ready(
  sortedData(
    'pay_term',
    knownFirst((office) => office.termPayCents, PAID_OFFICES),
  ),
) satisfies ExploreViewModel;

export const exploreSortPayHourly = ready(
  sortedData(
    'pay_hourly',
    knownFirst((office) => office.effectiveHourlyCents, PAID_OFFICES),
  ),
) satisfies ExploreViewModel;

export const exploreSortOverall = ready(
  sortedData(
    'overall',
    knownFirst(
      (office) => office.overall,
      FIXTURE_EXPLORE_OFFICES.map((office) => ({
        ...office,
        overall: office.opportunity === null ? null : Math.round(office.opportunity * 0.9),
      })),
    ),
  ),
) satisfies ExploreViewModel;

const OPEN_REASONS = ['vacant', 'term_limited', 'not_running'] as const;

/** Only offices whose seat is known to be open, one of each reason in turn. */
export const exploreOpenSeats = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, openSeat: true },
  activeFilterCount: 1,
  grid: {
    ...GRID_DATA.grid,
    items: cellsOf(
      FIXTURE_EXPLORE_OFFICES.map((office, index) => ({
        ...office,
        openSeat: OPEN_REASONS[index % OPEN_REASONS.length] ?? null,
      })),
    ),
    source: 'offices',
  },
  total: FIXTURE_EXPLORE_OFFICES.length,
}) satisfies ExploreViewModel;

/** Offices that vote within half a year, one of them on a day that is only expected. */
export const exploreNextVotes = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, voteWithin: 180 },
  activeFilterCount: 1,
  grid: {
    ...GRID_DATA.grid,
    items: cellsOf(
      FIXTURE_EXPLORE_OFFICES.map((office, index) => ({
        ...office,
        nextVote: {
          electionDate: index % 2 === 0 ? '2027-03-02' : '2027-04-06',
          kind:
            (['primary', 'general', 'primary_runoff', 'general'] as const)[index % 4] ?? 'general',
          expected: index % 3 === 1,
        },
      })),
    ),
    source: 'offices',
  },
  total: FIXTURE_EXPLORE_OFFICES.length,
}) satisfies ExploreViewModel;

/** The same filter in the open Filters, which says whom it leaves out. */
export const exploreFiltersNextVote = ready({
  ...exploreNextVotes.data,
  filtersOpen: true,
  pendingTotal: FIXTURE_EXPLORE_OFFICES.length,
}) satisfies ExploreViewModel;

/** The open-seat filter in the open Filters, which says what it does not claim. */
export const exploreFiltersOpenSeat = ready({
  ...exploreOpenSeats.data,
  filtersOpen: true,
  pendingTotal: FIXTURE_EXPLORE_OFFICES.length,
}) satisfies ExploreViewModel;

// A viewer with no issues: the impact chip reads "Most impact" and Impact's single-issue rule applies.
export const exploreSortImpactNoIssues = ready({
  ...sortedData(
    'impact',
    sortedBy((office) => office.impact),
  ),
  visitor: null,
  viewerIssueIds: [],
}) satisfies ExploreViewModel;

/** The person's own districts, counted: the heading of the mixed grid says how many offices they hold. */
export const exploreGridCounted = ready({
  ...exploreGrid.data,
  total: 38,
}) satisfies ExploreViewModel;

/** The offices of one level that pay a set sum, with the filters open and counted. */
export const exploreFiltersSet = ready({
  ...GRID_DATA,
  filters: { ...DEFAULT_EXPLORE_FILTERS, minPayCents: 4000000, level: 'county' },
  activeFilterCount: 2,
  filtersOpen: true,
  pendingTotal: 38,
  grid: { ...GRID_DATA.grid, source: 'offices' },
  total: 38,
  // The map's buttons stand at the level the filters hold.
  map: {
    ...MAP,
    props: {
      ...MAP_PROPS,
      filter: { ...MAP_PROPS.filter, level: 'county', minPayCents: 4000000 },
    },
  },
}) satisfies ExploreViewModel;

/** One topic over the own districts, then the rest of the state, then the country: each named. */
export const explorePhases = ready({
  ...exploreGrid.data,
  selectedIssueId: 'rent-housing',
  total: 4,
  grid: {
    ...exploreGrid.data.grid,
    state: 'NC',
    items: exploreGrid.data.grid.items.map((cell, index) => ({
      ...cell,
      phase: index < 4 ? 'mine' : index < 7 ? 'state' : 'nation',
    })),
  },
}) satisfies ExploreViewModel;

/** The first visit: no heart was pressed on this device yet. */
export const exploreTopicsHint = ready({
  ...exploreGrid.data,
  hearts: { ...exploreGrid.data.hearts, showsHint: true },
}) satisfies ExploreViewModel;

/** A heart that could not be saved stands as it was, with the way to try again. */
export const exploreHeartFailed = ready({
  ...exploreGrid.data,
  hearts: { ...exploreGrid.data.hearts, failedIssueIds: ['transit'] },
}) satisfies ExploreViewModel;

/** The likes changed while the person was reading further down. */
export const exploreUpdatesReady = ready({
  ...exploreGrid.data,
  grid: { ...exploreGrid.data.grid, updatesReady: true },
}) satisfies ExploreViewModel;

/** One topic and nothing that matches it. */
export const exploreTopicEmpty = ready({
  ...exploreGrid.data,
  selectedIssueId: 'nominations',
  grid: { ...exploreGrid.data.grid, items: [], status: 'end' },
}) satisfies ExploreViewModel;

/** The topics could not be read: the offices and the map are there all the same. */
export const exploreTopicsFailed = ready({
  ...exploreGrid.data,
  issues: [],
  issuesFailed: true,
}) satisfies ExploreViewModel;

/** Too many requests in a short time: what was read stays under the notice. */
export const exploreRateLimited = ready({
  ...exploreGrid.data,
  grid: { ...exploreGrid.data.grid, status: 'moreFailed', errorCode: 'rate_limited' },
}) satisfies ExploreViewModel;

const VISITOR_ZIP = '00000';

const ZIP_PLACE: ZipPlace = {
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
  officeCount: 38,
  precision: 'approx',
};

const VISITOR: ExploreVisitor = {
  zip: { status: 'none', code: null, place: null, onSubmit: () => true, onClear: noop },
  near: { isBusy: false, onPress: noop },
  reachedLimit: false,
  signUpHref: '/sign-in?next=%2Fexplore',
};

/** A person with no account and no ZIP code: the whole country, and the field that takes a code. */
const VISITOR_DATA: ExploreReadyData = {
  ...exploreGrid.data,
  visitor: VISITOR,
  viewerIssueIds: [],
  hasLocation: false,
};

function visitorZip(zip: Partial<ExploreVisitor['zip']>): ExploreReadyData {
  return { ...VISITOR_DATA, visitor: { ...VISITOR, zip: { ...VISITOR.zip, ...zip } } };
}

export const exploreVisitor = ready(VISITOR_DATA) satisfies ExploreViewModel;

export const exploreVisitorZip = ready({
  ...visitorZip({ status: 'ready', code: VISITOR_ZIP, place: ZIP_PLACE }),
  hasLocation: true,
  total: 38,
}) satisfies ExploreViewModel;

export const exploreVisitorZipUnknown = ready(
  visitorZip({ status: 'unknown', code: VISITOR_ZIP }),
) satisfies ExploreViewModel;

export const exploreVisitorZipFailed = ready(
  visitorZip({ status: 'failed', code: VISITOR_ZIP }),
) satisfies ExploreViewModel;

/** The list ended at the most a visitor reads. */
export const exploreVisitorListEnd = ready({
  ...VISITOR_DATA,
  visitor: { ...VISITOR, reachedLimit: true },
  grid: { ...VISITOR_DATA.grid, status: 'end' },
}) satisfies ExploreViewModel;

/** The day's reading was done while the list was open: what was read stays. */
export const exploreVisitorDailyLimit = ready({
  ...VISITOR_DATA,
  grid: { ...VISITOR_DATA.grid, status: 'moreFailed', errorCode: 'daily_limit_reached' },
}) satisfies ExploreViewModel;

/** The day's reading was done before Explore had anything to show. */
export const exploreDailyLimit = {
  status: 'error',
  code: 'daily_limit_reached',
  onRetry: noop,
} satisfies ExploreViewModel;
