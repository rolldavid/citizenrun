// SCR-explore: the data half of Explore. The search text, a place's point and the device's position
// live only in memory for the visit (MAP-privacy; INV-04, INV-40, INV-48): never in the address, a
// log, an event, a query key of this file or device storage.
import { REGIONS, regionOf, VISITOR_LIST_MAX, VISITOR_PAGE_MAX, zipOf } from '@citizenrun/shared';
import type {
  ErrorCode,
  Issue,
  Level,
  LngLat,
  OfficeSummary,
  OfficeType,
  PersonSummary,
  TFunction,
} from '@citizenrun/shared';
import { getListExploreInfiniteQueryKey } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useOfficeToggles, useRunOffice } from '@/features/office';
import { useUserFollowToggle } from '@/features/profile';
import { useMe } from '@/features/system';
import {
  navigateTo,
  clearExploreOfficeParam,
  signInHref,
  takeSearchFocusRequest,
  useScreenFocused,
} from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { askForAccount, explorePathOf } from '@/lib/pending-action';
import type { PendingAction } from '@/lib/pending-action';
import { useAssumedPresence } from '@/lib/session-state';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { buildUserEntry } from '@/lib/view-models/user-href';
import {
  failureCode,
  querySource,
  readApiFailure,
  useIsAppFocused,
  useIsOnline,
  viewStateOf,
} from '@/lib/view-models/query';
import type { VisitorNearOutcome } from '@/lib/visitor-near';
import { clearVisitorZip, setVisitorZip, useVisitorZip } from '@/lib/visitor-zip';
import { location } from '@/platform/location';
import type { PermissionState, PositionOutcome } from '@/platform/location';
import { map } from '@/platform/map';
import { storage } from '@/platform/storage';

import {
  failedWith,
  likedWith,
  retryIssueHearts,
  setIssueLiked,
  useIssueHearts,
} from '../data/issue-hearts';
import { useExploreMix, useOfficeGrid } from '../data/use-explore-grid';
import { useFilterCount } from '../data/use-filter-count';
import { useMapResources } from '../data/use-map-resources';
import { useMyDistricts } from '../data/use-my-districts';
import { useOfficeForMap } from '../data/use-office-for-map';
import { useOfficeSearch, useRecordSearchClick } from '../data/use-office-search';
import { usePersonFollowToggle } from '../data/use-person-follow-toggle';
import { usePlaceSheet } from '../data/use-place-sheet';
import { useSuggestPlaces } from '../data/use-place-search';
import { useExploreIssues } from '../data/use-reference';
import { useZipExploreMix, useZipFilterCount, useZipOfficeGrid } from '../data/use-zip-explore';
import { homeBounds } from '../map/home-bounds';
import { mapFilterOf, unmappedFilters } from '../map/match-count';
import { AUTO_MAX_ZOOM, NEAR_ME_ZOOM, PLACE_ZOOM } from '../map/map-constants';
import type {
  MapCameraRequest,
  MapSelection,
  MapViewport,
  OfficeMapHandle,
  OfficeMapProps,
  PlaceAsked,
} from '../map/office-map.types';
import { selectionForOffice } from '../map/selection';
import { NO_TRAIL, backTo, trailAfter } from '../map/selection-trail';
import type { Trail } from '../map/selection-trail';

import {
  activeFilterCount,
  buildSearchSections,
  cellsOf,
  exploreParams,
  filtersForVisitor,
  firstOpenSequenceOf,
  gridSourceOf,
  highlightOf,
  isSearched,
  isZipText,
  mixOfKinds,
  officeCellsOf,
  officeEntryOf,
  officeListParams,
  pagedStatusOf,
  personSubjectOf,
  repeatsOnly,
  settledFilters,
  sheetPlaceOf,
  staysSelected,
  visitorEntryOf,
} from './explore.build';
import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type {
  ExploreFilters,
  ExploreMap,
  ExploreReadyData,
  ExploreSearch,
  ExploreViewModel,
  ExploreVisitor,
} from './explore.types';
import { markFirstOpenPlayed, useFirstOpenOwed } from './first-open-session';
import { toMapViewerDistricts } from './map-viewer-districts';
import { placeFilterParams } from './place-offices.build';
import { groupedPlaceOf, usePlaceGroups } from './use-place-groups';
import { nearMeDecision } from './near-me';
import type { NearMeDecision, NearMeInput } from './near-me';
import { officeSubjectDetail } from './office-subject';
import { useGridRun } from './use-grid-run';
import { useZipHome } from './use-zip-home';

export type UseExploreViewModelInput = {
  office?: string | null;
  view: 'map' | null;
  mapRef: RefObject<OfficeMapHandle | null>;
};

const SEARCH_DEBOUNCE_MS = 300;
const PLACE_DEBOUNCE_MS = 250;
/** How long what was found waits for the places, which stand above it, once it is there. */
const PLACE_WAIT_MS = 2000;
const PLACE_MIN_CHARS = 3;
const PLACE_MAX = 5;
const COUNT_DEBOUNCE_MS = 300;
const GRID_PAGE = 20;
const COUNT_LIMIT = 1;
/** The pauses between the questions for the person's own list while everyone's stands in for it. */
const STAND_IN_PAUSES_MS = [10_000, 20_000, 40_000, 80_000, 160_000, 300_000] as const;
/** Asked often enough, or told to stop: from here on the person's press asks. */
const STAND_IN_OVER = STAND_IN_PAUSES_MS.length;
const SET_LOCATION_HREF = '/settings/location';

type PlaceRow = ExploreSearch['places'][number];
type NearMeState = ExploreMap['nearMe'];
type MapState = Parameters<OfficeMapProps['onStateChange']>[0];
type Timer = ReturnType<typeof setTimeout>;

const IDLE_NEAR_ME: NearMeState = { status: 'idle', failure: null };
const NO_PLACES: readonly PlaceRow[] = [];
const NO_SECTIONS: Pick<ExploreSearch, 'offices' | 'people' | 'users' | 'order'> = {
  offices: [],
  people: [],
  users: [],
  order: [],
};

/** The visit's state: memory only, never device storage. */
type State = {
  mode: 'grid' | 'map';
  preloadOnMount: boolean;
  selectedIssueId: string | null;
  filters: ExploreFilters;
  filtersOpen: boolean;
  countFilters: ExploreFilters | null; // the debounced pending filters; null while the sheet is closed
  searchFocused: boolean;
  searchHasText: boolean;
  searchQ: string | null; // the debounced search text
  focusSeq: number;
  places: readonly PlaceRow[];
  placesFor: string | null; // the text `places` answers; null before one was typed
  clearedSeq: number;
  selection: MapSelection | null;
  trail: Trail; // how the chosen place was come to: the way back
  toldUnder: string | null; // the filters under which the chosen place's number was read on the map
  shown: boolean; // the map has said where it stands with this place chosen
  highlight: OfficeMapProps['highlight'];
  markedCells: readonly string[]; // the tiles of the district under the pointer on the map
  cameraRequest: MapCameraRequest | null;
  sessionViewport: MapViewport | null;
  mapStatus: MapState;
  mapUnsupported: boolean; // OfficeMap said 'unsupported' once in this visit
  nearMe: NearMeState;
  hoveredIndex: number | null;
  updatesReady: boolean; // the likes changed while the person read on: the list on screen is the one before
  standInAsks: number; // how often the own list was asked for in place of everyone's
  rebuilds: number; // how often the opening list was begun anew from its top
  topicsUsed: boolean; // a topic was chosen or liked on this device: the hint has done its work
};

type Update = Partial<State> | ((state: State) => Partial<State>);

function applyUpdate(state: State, update: Update): State {
  return { ...state, ...(typeof update === 'function' ? update(state) : update) };
}

const NO_CELLS: readonly string[] = [];
const NO_ISSUES: readonly Issue[] = [];
/** The list Explore opens with: no topic, no filter, the ordinary order. */
const OPENING_KEY = getListExploreInfiniteQueryKey(exploreParams(null));

function initialState(view: 'map' | null): State {
  return {
    mode: view === 'map' ? 'map' : 'grid',
    preloadOnMount: view !== 'map',
    selectedIssueId: null,
    filters: DEFAULT_EXPLORE_FILTERS,
    filtersOpen: false,
    countFilters: null,
    searchFocused: false,
    searchHasText: false,
    searchQ: null,
    focusSeq: 0,
    places: NO_PLACES,
    placesFor: null,
    clearedSeq: 0,
    selection: null,
    trail: NO_TRAIL,
    toldUnder: null,
    shown: true,
    highlight: null,
    markedCells: NO_CELLS,
    cameraRequest: null,
    sessionViewport: null,
    mapStatus: 'loading',
    mapUnsupported: false,
    nearMe: IDLE_NEAR_ME,
    hoveredIndex: null,
    updatesReady: false,
    standInAsks: 0,
    rebuilds: 0,
    topicsUsed: storage.get('explore.topicsUsed') === true,
  };
}

const SEARCH_CLOSED: Partial<State> = {
  searchQ: null,
  places: NO_PLACES,
  placesFor: null,
  searchFocused: false,
  searchHasText: false,
};

const NO_OFFICE_TYPES: readonly OfficeType[] = [];
const NO_SELECTION: Partial<State> = {
  selection: null,
  trail: NO_TRAIL,
  toldUnder: null,
  shown: true,
  highlight: null,
  hoveredIndex: null,
};

/** The filters as they are kept, and what of the map goes with a level that is no longer chosen. */
function withFilters(state: State, next: ExploreFilters): Partial<State> {
  const filters = settledFilters(next);
  return {
    filters,
    // While the choices stay open their count follows them.
    countFilters: state.filtersOpen ? filters : state.countFilters,
    ...(filters.level === state.filters.level
      ? {}
      : staysSelected(state.selection, filters.level)
        ? { highlight: null, hoveredIndex: null }
        : NO_SELECTION),
  };
}

/** What the view-model keeps outside React state for the visit: timers, sequences and points. */
type Live = {
  searchText: string;
  searchTimer: Timer | null;
  placeTimer: Timer | null;
  countTimer: Timer | null;
  placeSeq: number;
  standing: string | null; // the text whose offices, people or accounts are shown as its answer
  scrolled: number; // how far the grid is scrolled
  marked: string; // the ids of the marked tiles, to tell a change
  placePoints: Map<string, { point: LngLat; choose: PlaceAsked | null }>;
  cameraSeq: number;
  officeLink: 'pending' | 'applied' | 'cleared';
  nearMeBusy: boolean;
  mounted: boolean;
};

function newLive(): Live {
  return {
    searchText: '',
    searchTimer: null,
    placeTimer: null,
    countTimer: null,
    placeSeq: 0,
    standing: null,
    scrolled: 0,
    marked: '',
    placePoints: new Map(),
    cameraSeq: 0,
    officeLink: 'pending',
    nearMeBusy: false,
    mounted: true,
  };
}

function stopTimer(timer: Timer | null): null {
  if (timer !== null) clearTimeout(timer);
  return null;
}

/** The place a suggestion names, to be chosen once the map is there. A typed address opens nothing by itself. */
function placeAskedFor(kind: PlaceRow['kind']): PlaceAsked | null {
  switch (kind) {
    case 'county':
    case 'city':
    case 'township':
      return kind;
    case 'zip':
      return 'smallest';
    case 'address':
      return null;
  }
}

/** Whether the server says that too much was asked. */
function isLimitCode(code: ErrorCode): boolean {
  return code === 'rate_limited' || code === 'daily_limit_reached';
}

function isGrant(state: PermissionState): boolean {
  return state === 'granted' || state === 'limited';
}

/** PM-location's sequence for "Near me": the press asks; a blocked permission never does. */
async function readNearMe(onLocating: () => void): Promise<NearMeInput> {
  let permission = await location.getPermission();
  if (permission === 'undetermined' || permission === 'denied') {
    permission = await location.requestPermission();
  }
  if (!isGrant(permission)) {
    return { kind: 'permission', state: permission };
  }
  onLocating();
  return location.getCurrentPosition();
}

/** Asks where a visitor is; the code comes with the press. */
async function visitorNear(onLocating: () => void): Promise<VisitorNearOutcome> {
  try {
    const { findVisitorNear } = await import('@/lib/visitor-near');
    return await findVisitorNear(onLocating);
  } catch {
    return { kind: 'failed' };
  }
}

/** Why no place was found for a visitor who asked for the offices around them; null when one was. */
function visitorNearFailure(outcome: VisitorNearOutcome): NearMeState['failure'] {
  switch (outcome.kind) {
    case 'found':
    case 'replaced':
      return null;
    case 'nowhere':
      return 'outside_us';
    case 'failed':
      return 'failed';
    case 'permission':
    case 'denied':
    case 'unavailable': {
      const decision = nearMeDecision(outcome, [], null);
      return decision.kind === 'fail' ? decision.failure : null;
    }
  }
}

/** The cells of a list of pages, without repeats. */
function uniqueOffices(pages: readonly { items: readonly OfficeSummary[] }[]): OfficeSummary[] {
  const seen = new Set<string>();
  return pages
    .flatMap((page) => page.items)
    .filter((office) => {
      if (seen.has(office.id)) return false;
      seen.add(office.id);
      return true;
    });
}

/** SCR-explore. */
export function useExploreViewModel(input: UseExploreViewModelInput): ExploreViewModel {
  const { view, mapRef, office = null } = input;
  const linked = useOfficeForMap(office);
  const { me, source: meSource } = useMe();
  // Known to have no session: Explore is built from public data alone (D-1088).
  const presence = useAssumedPresence();
  const isVisitor = presence === 'absent';
  const typedZip = useVisitorZip();
  const zipHome = useZipHome(isVisitor ? typedZip : null);
  const zip = zipHome.status === 'ready' ? zipHome.zip : null;
  const isZipPending = zipHome.status === 'looking';
  const hasLocation = me?.location.isSet ?? false;
  const hearts = useIssueHearts();
  const viewerIssueIds = useMemo(
    () =>
      likedWith(me === null ? [] : me.issues.map((issue) => issue.issueId), me?.id ?? null, hearts),
    [me, hearts],
  );
  // The likes and the stars the server has: with others it orders the opening list another way.
  const savedIssues = me === null ? null : JSON.stringify([me.id, me.issues]);
  const issuesQuery = useExploreIssues();
  const online = useIsOnline();
  const toggles = useOfficeToggles();
  const { run } = useRunOffice();
  // A visitor's press: it asks for an account in place, and comes back to Explore, on the district
  // it showed.
  const askFromExplore = useCallback(
    (action: PendingAction, subject: SignUpSubject): void => {
      askForAccount(action, { from: 'explore', office, subject });
    },
    [office],
  );
  const { t: typedT, i18n } = useTranslation(['cards', 'office', 'common']);
  const locale = i18n.language;
  const now = useNow();
  const detailOf = useCallback(
    (row: OfficeSummary): string =>
      // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
      officeSubjectDetail(row, typedT as unknown as TFunction, { locale, now }),
    [typedT, locale, now],
  );
  const toEntry = useCallback(
    (row: OfficeSummary): OfficeEntry =>
      isVisitor ? visitorEntryOf(row, askFromExplore, detailOf) : officeEntryOf(row, toggles, run),
    [isVisitor, askFromExplore, detailOf, toggles, run],
  );

  const [state, update] = useReducer(applyUpdate, office === null ? view : 'map', initialState);
  const {
    mode,
    preloadOnMount,
    selectedIssueId,
    filters: chosenFilters,
    filtersOpen,
    countFilters,
    searchQ,
    selection,
    hoveredIndex,
  } = state;
  const liveRef = useRef<Live>(newLive());
  const screenFocused = useScreenFocused();

  // Every timer stops on unmount, and a late place answer is dropped.
  useEffect(() => {
    const live = liveRef.current;
    live.mounted = true;
    return () => {
      live.mounted = false;
      live.searchTimer = stopTimer(live.searchTimer);
      live.placeTimer = stopTimer(live.placeTimer);
      live.countTimer = stopTimer(live.countTimer);
      live.placePoints.clear();
      live.placeSeq += 1;
      live.searchText = '';
    };
  }, []);

  const filters = useMemo(
    () => (isVisitor ? filtersForVisitor(chosenFilters, zip !== null) : chosenFilters),
    [chosenFilters, isVisitor, zip],
  );

  // The grid: E-EXP-03 with no filter and the default sort, E-EXP-01 otherwise.
  const source = gridSourceOf(filters);
  const mixParams = useMemo(() => exploreParams(selectedIssueId), [selectedIssueId]);
  const listParams = useMemo(
    () => officeListParams(filters, selectedIssueId, GRID_PAGE),
    [filters, selectedIssueId],
  );
  // With a visitor's ZIP code the same two lists start from its districts (E-EXP-06, E-EXP-02).
  const isPlainGrid = zip === null && !isZipPending;
  // Not before the session is known: the API refuses a session that has ended, once.
  const canRead = isPlainGrid && presence !== 'unknown';
  const isOpeningList = source === 'mix' && selectedIssueId === null && isPlainGrid;
  const { updatesReady, standInAsks } = state;
  const plainMix = useExploreMix(
    mixParams,
    source === 'mix' && canRead,
    (standIn) =>
      isOpeningList &&
      (updatesReady || standInAsks >= STAND_IN_OVER || (standIn && liveRef.current.scrolled > 0)),
  );
  const plainList = useOfficeGrid(listParams, source === 'offices' && canRead);
  const zipMix = useZipExploreMix(source === 'mix' ? zip : null, selectedIssueId);
  const zipList = useZipOfficeGrid(source === 'offices' ? zip : null, listParams);
  const mix = isPlainGrid ? plainMix : zipMix;
  const list = isPlainGrid ? plainList : zipList;
  const mixCells = useMemo(
    () =>
      mix.data === undefined
        ? []
        : cellsOf(
            mix.data.pages.flatMap((page) => page.items),
            toEntry,
          ),
    [mix.data, toEntry],
  );
  const listCells = useMemo(
    () =>
      list.data === undefined
        ? []
        : officeCellsOf(
            list.data.pages.flatMap((page) => page.items),
            toEntry,
          ),
    [list.data, toEntry],
  );
  const grid = source === 'mix' ? mix : list;
  // The mixed grid with some kinds left out reads on until it has enough tiles of the others.
  const kinds = useMemo(
    () =>
      mixOfKinds({
        cells: mixCells,
        pages: (mix.data?.pages ?? []).map((page) => page.items.map((item) => item.kind)),
        filters,
        hasNextPage: mix.hasNextPage,
      }),
    [mixCells, mix.data, mix.hasNextPage, filters],
  );
  // The opening list is ordered by the likes. When the server has others than it was read with, it is
  // read again from its first page: at once while the person stands at its top, and with their press
  // once they have read on, so nothing moves under them.
  const client = useQueryClient();
  const { refetch } = grid;
  const readAnew = useCallback(async (): Promise<void> => {
    if (isOpeningList) {
      // A page of the order before never lands in the new one.
      await client.cancelQueries({ queryKey: OPENING_KEY });
      client.setQueryData<InfiniteData<unknown>>(
        OPENING_KEY,
        (read) =>
          read && { pages: read.pages.slice(0, 1), pageParams: read.pageParams.slice(0, 1) },
      );
    }
    const { error } = await refetch();
    // Too many questions already: no other one goes out by itself.
    if (error !== null && isLimitCode(failureCode(readApiFailure(error)))) {
      update({ standInAsks: STAND_IN_OVER });
    }
  }, [client, isOpeningList, refetch]);
  const orderedBy = useRef(savedIssues);
  useEffect(() => {
    const before = orderedBy.current;
    orderedBy.current = savedIssues;
    // The first answer about the person, and another person's, begin lists of their own.
    const changed = before !== null && savedIssues !== null && before !== savedIssues;
    if (!isOpeningList) {
      // Not kept for the way back from a topic or a filter: it is of the likes before.
      if (changed || updatesReady) client.removeQueries({ queryKey: OPENING_KEY });
      if (updatesReady) update({ updatesReady: false });
    } else if (changed) {
      if (liveRef.current.scrolled > 0) update({ updatesReady: true });
      else void readAnew();
    }
  }, [client, savedIssues, isOpeningList, updatesReady, readAnew]);
  const showUpdated = (): void => {
    liveRef.current.scrolled = 0;
    update((current) => ({
      updatesReady: false,
      standInAsks: 0,
      rebuilds: current.rebuilds + 1,
    }));
    void readAnew();
  };
  // The server refuses to go on with a list whose order has changed since: the likes changed on another
  // device, or the order is new. It is the same as a change made here: the list begins again with a press.
  const isRefused =
    grid.isFetchNextPageError && failureCode(readApiFailure(grid.error)) === 'invalid_cursor';
  useEffect(() => {
    if (isRefused && isOpeningList) update({ updatesReady: true });
  }, [isRefused, isOpeningList]);
  // The server was too busy for the person's own list and gave everyone's first page: it is asked again
  // in growing pauses, only while the person has Explore in front of them, and in the end with their press.
  const isStandIn = isOpeningList && mix.data?.pages[0]?.standIn === true;
  const appFocused = useIsAppFocused();
  const standInPause =
    isStandIn && screenFocused && appFocused ? STAND_IN_PAUSES_MS[standInAsks] : undefined;
  useEffect(() => {
    if (standInPause === undefined) return undefined;
    const timer = setTimeout(() => {
      if (liveRef.current.scrolled > 0) {
        update({ standInAsks: STAND_IN_OVER });
        return;
      }
      update((current) => ({ standInAsks: current.standInAsks + 1 }));
      void readAnew();
    }, standInPause);
    return () => {
      clearTimeout(timer);
    };
  }, [standInPause, readAnew]);
  useEffect(() => {
    if (!isStandIn && standInAsks > 0) update({ standInAsks: 0 });
  }, [isStandIn, standInAsks]);
  // What stands on screen is of an order that is no more: it is not gone on with.
  const isOutdated = isRefused || (isOpeningList && updatesReady);
  const { fetchNextPage: fetchNextMixPage } = mix;
  const repeats = useMemo(
    () => mix.hasNextPage && repeatsOnly((mix.data?.pages ?? []).map((page) => page.items)),
    [mix.data, mix.hasNextPage],
  );
  const readsOn =
    source === 'mix' &&
    (kinds.needsMore || (repeats && !kinds.ended)) &&
    !isOutdated &&
    !mix.isFetching &&
    !mix.isFetchNextPageError;
  const mixPages = mix.data?.pages.length ?? 0;
  useEffect(() => {
    // Each page that arrives asks again: one may be read before the last answer was drawn.
    if (readsOn && mixPages > 0) void fetchNextMixPage();
  }, [readsOn, mixPages, fetchNextMixPage]);
  const gridCells = source === 'mix' ? kinds.cells : listCells;
  const gridEnded = source === 'mix' && kinds.ended;
  // The grid decides the screen's state only on the first load. Once it has drawn, a chip or a
  // filter loads, fails and retries in the results alone: the map, the chips, the search field and
  // the filter panel stay where they are, and so does focus.
  const [gridSeen, setGridSeen] = useState(false);
  if (!gridSeen && grid.data !== undefined) setGridSeen(true);
  const gridFailed = grid.data === undefined && grid.isError;
  const hasHome = isVisitor ? zip !== null : hasLocation;
  // D-518: the mixed grid carries no total. Where the person has districts, the offices in them are
  // counted for the heading, by the office list's own count.
  const homeParams = useMemo(
    () =>
      source === 'mix' && gridSeen && hasHome && filters.show.office
        ? officeListParams({ ...filters, scope: 'mine' }, selectedIssueId, COUNT_LIMIT)
        : null,
    [source, gridSeen, hasHome, filters, selectedIssueId],
  );
  const plainHomeTotal = useFilterCount(isPlainGrid ? homeParams : null).total;
  const zipHomeTotal = useZipFilterCount(zip, homeParams);
  const homeTotal = zip === null ? plainHomeTotal : zipHomeTotal;
  const total =
    source === 'offices' ? (list.data?.pages[0]?.total ?? null) : isStandIn ? null : homeTotal;

  // The filter sheet's count (D-518).
  const countParams = useMemo(
    () =>
      filtersOpen && countFilters !== null
        ? officeListParams(
            isVisitor ? filtersForVisitor(countFilters, zip !== null) : countFilters,
            selectedIssueId,
            COUNT_LIMIT,
          )
        : null,
    [filtersOpen, countFilters, isVisitor, zip, selectedIssueId],
  );
  const plainTotal = useFilterCount(zip === null ? countParams : null).total;
  const zipTotal = useZipFilterCount(zip, countParams);
  const pendingTotal = zip === null ? plainTotal : zipTotal;

  // Search.
  const searched = useOfficeSearch(searchQ);
  const recordClick = useRecordSearchClick();
  const suggestPlaces = useSuggestPlaces();
  const searchResult = searched.result;
  // E-USR-05 / E-USR-06 from an Accounts row, optimistic.
  const { toggle: onToggleUserFollow } = useUserFollowToggle();
  const viewerId = me?.id ?? null;
  // E-PPL-03 / E-PPL-04 from a People row, optimistic.
  const togglePersonFollow = usePersonFollowToggle();
  const askToFollowPerson = useCallback(
    (person: PersonSummary): void => {
      askFromExplore(
        { kind: 'follow_person', personId: person.id, slug: person.slug },
        personSubjectOf(person),
      );
    },
    [askFromExplore],
  );
  const onToggleFollowPerson = isVisitor ? askToFollowPerson : togglePersonFollow;
  const sections = useMemo(
    () =>
      searchResult === null
        ? NO_SECTIONS
        : buildSearchSections(searchResult, {
            office: toEntry,
            onToggleFollowPerson,
            user: (user) => buildUserEntry(user, { viewerId, onToggleFollow: onToggleUserFollow }),
          }),
    [searchResult, toEntry, onToggleFollowPerson, viewerId, onToggleUserFollow],
  );
  const { offices: searchOffices, people: searchPeople, users: searchUsers } = sections;

  // The map's inputs.
  const resources = useMapResources();
  const districts = useMyDistricts(hasLocation);
  const zipPlace = zipHome.place;
  const viewerDistricts = useMemo(
    () => toMapViewerDistricts(zipPlace?.districts ?? districts.data ?? []),
    [districts.data, zipPlace],
  );
  const meBbox = zipPlace?.bbox ?? me?.location.bbox ?? null;
  const home = useMemo(() => homeBounds(viewerDistricts, meBbox), [viewerDistricts, meBbox]);
  // The map opens once: not before it is known where the person lives.
  const homeReady = isVisitor
    ? !isZipPending
    : me !== null && (!hasLocation || districts.status !== 'pending');
  // MAP-first-open-sequence: owed once per signed-in user in an app session, and used up by the
  // first mount of the map.
  const userId = me?.id ?? null;
  const firstOpenOwed = useFirstOpenOwed(userId);

  useEffect(() => {
    if (preloadOnMount) void map.preload();
  }, [preloadOnMount]);

  // The place sheet.
  // A state, a county, a city or a township lists its offices by level; anything else lists the
  // offices of its own district.
  // Like the grid, a place is read once the session is known.
  const readSelection = presence === 'unknown' ? null : selection;
  const byLevel = usePlaceGroups({
    districtId: groupedPlaceOf(readSelection),
    filters,
    selectedIssueId,
    officeTypes: resources.officeTypes ?? NO_OFFICE_TYPES,
    toEntry,
  });
  const flat = byLevel === null;
  // The list of one district's offices takes the filters the map draws by, so the two agree.
  const sheetFilters = useMemo(
    () => placeFilterParams(filters, selectedIssueId),
    [filters, selectedIssueId],
  );
  const sheetFiltered = Object.keys(sheetFilters).length > 0;
  // The filters a number on the map is counted under, to tell whether it is still the list's. Impact is
  // the list's alone: with it no number says what the list holds.
  const countsNow = sheetFilters.minImpact === undefined ? JSON.stringify(sheetFilters) : null;
  const sheetQuery = usePlaceSheet(
    flat ? (readSelection?.districtId ?? null) : null,
    filters.sort,
    sheetFilters,
  );
  const sheetOffices = useMemo(
    () => (sheetQuery.data === undefined ? [] : uniqueOffices(sheetQuery.data.pages)),
    [sheetQuery.data],
  );
  const sheetEntries = useMemo(() => sheetOffices.map(toEntry), [sheetOffices, toEntry]);
  // The list's own number, and only while it agrees with the rows: more are to come than are read.
  const listTotal = sheetQuery.data?.pages[0]?.total ?? null;
  const sheetTotal =
    listTotal !== null && sheetQuery.hasNextPage && listTotal > sheetOffices.length
      ? listTotal
      : null;

  const closeSearch = useCallback(() => {
    const live = liveRef.current;
    live.searchTimer = stopTimer(live.searchTimer);
    live.placeTimer = stopTimer(live.placeTimer);
    live.searchText = '';
    live.placeSeq += 1;
    live.placePoints.clear();
    update(SEARCH_CLOSED);
  }, []);

  // Mark a pending link consumed too. A slow response cannot replace a newer manual choice.
  const forgetOffice = useCallback(() => {
    if (office === null || liveRef.current.officeLink === 'cleared') return;
    liveRef.current.officeLink = 'cleared';
    clearExploreOfficeParam();
  }, [office]);

  useEffect(() => {
    if (view === 'map' || office !== null) update({ mode: 'map' });
  }, [view, office]);

  useEffect(() => {
    liveRef.current.officeLink = 'pending';
    if (office !== null) update({ ...NO_SELECTION, cameraRequest: null });
  }, [office]);

  useEffect(() => {
    const live = liveRef.current;
    if (office === null || live.officeLink !== 'pending') return;
    if (linked.data === undefined) {
      if (linked.isError) forgetOffice();
      return;
    }
    live.officeLink = 'applied';
    live.cameraSeq += 1;
    const opened = selectionForOffice(linked.data, live.cameraSeq);
    closeSearch();
    const { level } = linked.data;
    update((current) => ({
      mode: 'map',
      // A level that leaves the office out gives way to All.
      ...(current.filters.level === null || current.filters.level === level
        ? {}
        : withFilters(current, { ...current.filters, level: null })),
      selection: opened.selection,
      cameraRequest: opened.cameraRequest,
      highlight: null,
      hoveredIndex: null,
    }));
  }, [closeSearch, office, linked.data, linked.isError, forgetOffice]);

  // A ZIP code typed once Explore is open moves the map to it; one kept from before opens the map there.
  const zipBounds = zipPlace === null ? null : home;
  const movedTo = useRef<typeof zipPlace>(null);
  useEffect(() => {
    if (zipPlace === movedTo.current) return;
    movedTo.current = zipPlace;
    if (zipPlace === null) return;
    const live = liveRef.current;
    live.cameraSeq += 1;
    const seq = live.cameraSeq;
    update({
      ...NO_SELECTION,
      cameraRequest:
        zipBounds === null
          ? null
          : { seq, kind: 'bounds', bounds: zipBounds, maxZoom: AUTO_MAX_ZOOM },
    });
  }, [zipBounds, zipPlace]);

  // A ZIP code typed in the search field is answered by the grid, the map and the notice above the
  // grid: search closes and hands the screen back.
  const zipStatus = zipHome.status;
  const gridRun = useGridRun(filters, selectedIssueId, zipStatus, state.rebuilds);
  const answeredStatus = useRef<typeof zipStatus>('none');
  useEffect(() => {
    const before = answeredStatus.current;
    answeredStatus.current = zipStatus;
    if (
      before === 'looking' &&
      zipStatus !== 'looking' &&
      isZipText(liveRef.current.searchText.trim())
    ) {
      closeSearch();
    }
  }, [zipStatus, closeSearch]);

  const changeSelection = (next: MapSelection | null, isNeighbour = false): void => {
    forgetOffice();
    // The place's offices are listed where the search results stand.
    if (next !== null) closeSearch();
    update((current) => ({
      ...NO_SELECTION,
      selection: next,
      toldUnder: countsNow,
      shown: next === null,
      trail:
        next === null
          ? NO_TRAIL
          : isNeighbour
            ? current.trail
            : trailAfter(
                current.trail,
                {
                  selection: current.selection,
                  // A place left before the map had moved to it has no view of its own.
                  view: current.shown ? current.sessionViewport : null,
                  toldUnder: current.toldUnder,
                },
                next,
              ),
      clearedSeq: current.clearedSeq + (current.selection !== null && next === null ? 1 : 0),
    }));
  };

  /** One press back: to the larger place this one was chosen from, else to the map with nothing chosen. */
  const stepBack = (): void => {
    forgetOffice();
    const live = liveRef.current;
    live.cameraSeq += 1;
    const seq = live.cameraSeq;
    update((current) => {
      if (current.selection === null) return {};
      const step = current.trail.at(-1);
      const view = step?.view ?? null;
      const selection = step?.selection ?? null;
      return {
        ...NO_SELECTION,
        selection,
        trail: current.trail.slice(0, -1),
        toldUnder: step?.toldUnder ?? null,
        shown: view !== null || selection === null,
        // Where the map is going, so a place pressed on the way there leads back to it.
        sessionViewport: view ?? current.sessionViewport,
        cameraRequest:
          view !== null
            ? { seq, kind: 'view', view }
            : selection !== null
              ? { seq, kind: 'chosen' }
              : // On a link to an office, and before the map said where it stands: what it opens on.
                {
                  seq,
                  kind: 'bounds',
                  bounds: home ?? REGIONS[current.sessionViewport?.area ?? 'lower48'].fit,
                  maxZoom: AUTO_MAX_ZOOM,
                },
        clearedSeq: current.clearedSeq + (selection === null ? 1 : 0),
      };
    });
  };

  const onQueryChange = (text: string): void => {
    const live = liveRef.current;
    live.searchText = text;
    const trimmed = text.trim();
    live.searchTimer = stopTimer(live.searchTimer);
    live.placeTimer = stopTimer(live.placeTimer);
    if (isVisitor && isZipText(trimmed)) {
      // A ZIP code, or the start of one, never goes into a search: its address could be logged.
      update({ searchHasText: true, searchQ: null });
      if (zipOf(trimmed) !== null) {
        live.searchTimer = setTimeout(() => {
          live.searchTimer = null;
          setVisitorZip(trimmed);
          zipHome.retry();
          // The code in use is asked about once: its answer already stands behind the search.
          const isAnswered = zipHome.status === 'ready' || zipHome.status === 'unknown';
          if (isAnswered && zipHome.zip === zipOf(trimmed)) closeSearch();
        }, SEARCH_DEBOUNCE_MS);
      }
      return;
    }
    if (isSearched(trimmed, isVisitor)) {
      live.searchTimer = setTimeout(() => {
        live.searchTimer = null;
        update({ searchQ: trimmed });
      }, SEARCH_DEBOUNCE_MS);
      update({ searchHasText: true });
    } else {
      update({ searchHasText: trimmed !== '', searchQ: null });
    }
    // Place suggestions need an account.
    if (isVisitor || trimmed.length < PLACE_MIN_CHARS) {
      live.placeSeq += 1;
      live.placePoints.clear();
      update({ places: NO_PLACES, placesFor: trimmed });
      return;
    }
    live.placeTimer = setTimeout(() => {
      live.placeTimer = null;
      live.placeSeq += 1;
      const seq = live.placeSeq;
      void suggestPlaces(trimmed).then((outcome) => {
        // An older answer, or one that arrives after Explore is gone, is dropped.
        if (seq !== live.placeSeq || !live.mounted) return;
        // Rows that stand are not pushed down by places that come this late.
        if (live.standing === trimmed) return;
        live.placePoints.clear();
        if (!outcome.ok) {
          update({ places: NO_PLACES, placesFor: trimmed });
          return;
        }
        const rows = outcome.value.items.slice(0, PLACE_MAX).map((suggestion, index): PlaceRow => {
          const id = `p${String(index)}`;
          live.placePoints.set(id, {
            point: [suggestion.lng, suggestion.lat],
            choose: placeAskedFor(suggestion.kind),
          });
          return { id, label: suggestion.label, kind: suggestion.kind };
        });
        update({ places: rows, placesFor: trimmed });
      });
    }, PLACE_DEBOUNCE_MS);
  };

  const onOpenOffice = (officeId: string): void => {
    const entry = searchOffices.find((candidate) => candidate.office.id === officeId);
    if (entry === undefined) return;
    const searchId = searchResult?.searchId ?? null;
    // D-406: sent without waiting for it.
    if (searchId !== null) recordClick(searchId, officeId);
    navigateTo(entry.href);
  };

  const { meta, coverage, officeTypes, refetch: refetchResources } = resources;
  const onSelectPlace = (id: string): void => {
    const live = liveRef.current;
    const place = live.placePoints.get(id);
    if (place === undefined) return;
    const { point, choose } = place;
    const area = regionOf(point);
    // A place outside the covered areas is not followed.
    if (area === null || coverage === null || !coverage.areas.includes(area)) return;
    forgetOffice();
    closeSearch();
    live.cameraSeq += 1;
    update({
      ...NO_SELECTION,
      mode: 'map',
      cameraRequest: {
        seq: live.cameraSeq,
        kind: 'point',
        point,
        zoom: PLACE_ZOOM,
        // The place that was searched for is opened, not only shown.
        ...(choose === null ? {} : { choose }),
      },
    });
  };

  const answeredText = searched.answersQ && state.placesFor === searchQ ? searchQ : null;
  // The search has its answer and the places do not: it is shown without them after a while.
  const waitsForPlaces = searched.answersQ && state.placesFor !== searchQ ? searchQ : null;
  useEffect(() => {
    if (waitsForPlaces === null) return;
    let wait: ReturnType<typeof setTimeout>;
    const begin = (): void => {
      wait = setTimeout(() => {
        const live = liveRef.current;
        // Another text is in the field: its places may be here already. The wait begins again, for
        // a text that is put back before it is searched for.
        if (live.searchText.trim() !== waitsForPlaces) {
          begin();
          return;
        }
        live.placePoints.clear();
        update({ places: NO_PLACES, placesFor: waitsForPlaces });
      }, PLACE_WAIT_MS);
    };
    begin();
    return () => {
      clearTimeout(wait);
    };
  }, [waitsForPlaces]);
  const isFound = searchOffices.length + searchPeople.length + searchUsers.length > 0;
  useEffect(() => {
    liveRef.current.standing = isFound ? answeredText : null;
  }, [answeredText, isFound]);

  const search: ExploreSearch = {
    active: state.searchFocused || state.searchHasText,
    focusSeq: state.focusSeq,
    status: searched.status,
    answeredText,
    places: state.places,
    offices: searchOffices,
    people: searchPeople,
    users: searchUsers,
    order: sections.order,
    onQueryChange,
    onFocusChange: (focused) => {
      update({ searchFocused: focused });
    },
    onSelectPlace,
    onOpenOffice,
    onRetry: searched.retry,
    onClose: closeSearch,
  };

  const onRetry = (): void => {
    refetchResources();
    update({ mapStatus: 'loading' });
  };

  const mapReady =
    resources.status === 'ready' &&
    homeReady &&
    meta !== null &&
    coverage !== null &&
    officeTypes !== null;

  const finishNearMe = (decision: NearMeDecision): void => {
    const live = liveRef.current;
    live.nearMeBusy = false;
    if (!live.mounted) return;
    if (decision.kind === 'fly') {
      live.cameraSeq += 1;
      update({
        nearMe: IDLE_NEAR_ME,
        cameraRequest: {
          seq: live.cameraSeq,
          kind: 'point',
          point: decision.point,
          zoom: NEAR_ME_ZOOM,
        },
      });
      return;
    }
    const failed: Partial<State> = { nearMe: { status: 'idle', failure: decision.failure } };
    if (decision.fallback === null) {
      update(failed);
      return;
    }
    live.cameraSeq += 1;
    update({
      ...failed,
      cameraRequest: {
        seq: live.cameraSeq,
        kind: 'bounds',
        bounds: decision.fallback,
        maxZoom: AUTO_MAX_ZOOM,
      },
    });
  };

  // A visitor has no home: the offices around them are those of the ZIP code nearest to them, in the
  // grid and on the map alike (D-1185).
  const onVisitorNear = (): void => {
    const live = liveRef.current;
    if (live.nearMeBusy || !online) return;
    live.nearMeBusy = true;
    update({ nearMe: { status: 'asking', failure: null } });
    void visitorNear(() => {
      if (live.mounted) update({ nearMe: { status: 'locating', failure: null } });
    }).then((outcome) => {
      live.nearMeBusy = false;
      if (live.mounted) {
        update({ nearMe: { status: 'idle', failure: visitorNearFailure(outcome) } });
      }
    });
  };

  const onNearMe = (): void => {
    if (isVisitor) {
      onVisitorNear();
      return;
    }
    const live = liveRef.current;
    // Nothing while a request runs, offline, or before the map has its props.
    if (live.nearMeBusy || state.nearMe.status !== 'idle' || !online || !mapReady) return;
    live.nearMeBusy = true;
    update({ nearMe: { status: 'asking', failure: null } });
    const areas = coverage.areas;
    void readNearMe(() => {
      if (live.mounted) update({ nearMe: { status: 'locating', failure: null } });
    })
      .catch((): PositionOutcome => ({ kind: 'unavailable', code: 'location.unavailable' }))
      .then((outcome) => {
        finishNearMe(nearMeDecision(outcome, areas, home));
      });
  };

  const mapFilter = useMemo(
    () => mapFilterOf(filters, selectedIssueId),
    [filters, selectedIssueId],
  );
  // The tile under the pointer, or with the focus, marks its district on the map beside it.
  const gridOffices = useMemo(() => {
    const offices = new Map<string, OfficeSummary>();
    for (const cell of gridCells) {
      if (cell.kind === 'office') offices.set(cell.office.office.id, cell.office.office);
      else if (cell.kind === 'candidate')
        offices.set(`candidate-${cell.candidacy.id}`, cell.office);
    }
    return offices;
  }, [gridCells]);
  const onHoverCell = useCallback(
    (cellId: string | null): void => {
      update({
        highlight: highlightOf(cellId === null ? null : (gridOffices.get(cellId) ?? null)),
      });
    },
    [gridOffices],
  );

  // The district under the pointer on the map marks its tiles in the list. Most districts have none
  // there, and then nothing is drawn again.
  const onHoverDistrict = useCallback(
    (district: OfficeMapProps['highlight']): void => {
      const cells =
        district === null
          ? NO_CELLS
          : [...gridOffices].flatMap(([cellId, office]) => {
              const own = highlightOf(office);
              return own?.tileId === district.tileId && own.level === district.level
                ? [cellId]
                : [];
            });
      const key = cells.join(' ');
      if (key === liveRef.current.marked) return;
      liveRef.current.marked = key;
      update({ markedCells: cells });
    },
    [gridOffices],
  );

  // D-1142: the level is a filter like the others. A selection that goes with it does not count as a
  // closed sheet: the focus stays on the control.
  const onSelectLevel = (level: Level | null): void => {
    forgetOffice();
    update((current) => withFilters(current, { ...current.filters, level }));
  };

  const props: ExploreMap['props'] = mapReady
    ? {
        meta,
        coverage,
        officeTypes,
        homeBounds: home,
        sessionViewport: state.sessionViewport,
        filter: mapFilter,
        impactFilterSet: unmappedFilters(filters).includes('minImpact'),
        // The likes order the list and leave none of its offices out: the map counts what it holds.
        selection,
        highlight: state.highlight,
        cameraRequest: state.cameraRequest,
        isOffline: !online,
        firstOpenSequence: firstOpenSequenceOf({
          firstOpenOwed,
          homeBounds: home,
          selection,
          cameraRequest: state.cameraRequest,
        }),
        onLevelChange: onSelectLevel,
        onSelectionChange: (next, cause) => {
          if (next === null && cause === 'key') stepBack();
          else changeSelection(next, cause === 'neighbor');
        },
        onHoverDistrict,
        onNearMe,
        // Kept in memory and sent nowhere.
        onViewportChange: (viewport) => {
          update({ sessionViewport: viewport, shown: true });
        },
        // Done with: the next mount of the map must not make the same move again.
        onCameraRequestEnd: (seq) => {
          update((current) => (current.cameraRequest?.seq === seq ? { cameraRequest: null } : {}));
        },
        onStateChange: (mapState) => {
          // Every mount of the map reports a state: the first one uses the first open up.
          if (userId !== null) markFirstOpenPlayed(userId);
          update((current) => ({
            mapStatus: mapState,
            mapUnsupported: current.mapUnsupported || mapState === 'unsupported',
          }));
        },
        onRetry,
      }
    : null;

  const mapStatus: ExploreMap['status'] = state.mapUnsupported
    ? 'unsupported'
    : resources.status === 'error'
      ? 'error'
      : !mapReady
        ? 'loading'
        : state.mapStatus;

  // What the number on the map said, until the place's own list answers. Under other filters it says nothing.
  const numbered = selection?.kind === 'district' && selection.listCount != null;
  const outdated = numbered && (countsNow === null || state.toldUnder !== countsNow);
  const counted: MapSelection | null = outdated
    ? { ...selection, officeCount: null, listCount: null }
    : selection;
  const listCount = counted?.kind === 'district' ? (counted.listCount ?? null) : null;
  const readMoreOfSheet = (): void => {
    if (sheetQuery.hasNextPage && !sheetQuery.isFetchingNextPage) void sheetQuery.fetchNextPage();
  };
  const sheet: ExploreMap['sheet'] =
    counted === null
      ? null
      : {
          place: sheetPlaceOf(
            counted,
            listTotal ?? listCount,
            sheetQuery.hasNextPage ? null : sheetOffices.length,
            hoveredIndex,
            sheetFiltered,
          ),
          listCount,
          back: backTo(state.trail),
          byLevel,
          filtered: Object.keys(sheetFilters).some((key) => key !== 'level'),
          sort: filters.sort,
          byVote: filters.voteWithin !== null,
          level: filters.level,
          onShowAllLevels: () => {
            // The way out of an empty place: it stays open, whatever it is.
            update((current) => ({
              ...withFilters(current, { ...current.filters, level: null }),
              selection: current.selection,
            }));
          },
          // The next page is read when the person asks for it. One that fails leaves the rows, and is
          // asked for again from the same place in the list.
          offices: {
            items: sheetEntries,
            status: pagedStatusOf(sheetQuery),
            onEndReached: readMoreOfSheet,
            onRetryMore: readMoreOfSheet,
          },
          listTotal: sheetTotal,
          errorCode:
            sheetQuery.isError && sheetQuery.data === undefined
              ? failureCode(readApiFailure(sheetQuery.error))
              : null,
          onRetry: () => {
            void sheetQuery.refetch();
          },
          // The map answers through onSelectionChange.
          onSwipePlace: (direction) => {
            mapRef.current?.selectNeighbor(direction);
          },
          onHoverOffice: (officeId) => {
            const index =
              officeId === null ? -1 : sheetOffices.findIndex((office) => office.id === officeId);
            // A row of a level's group is found among the groups' own rows.
            const grouped =
              officeId === null || flat
                ? undefined
                : byLevel.groups
                    .flatMap((group) => group.offices)
                    .find((entry) => entry.office.id === officeId)?.office;
            update({
              highlight: highlightOf(sheetOffices[index] ?? grouped ?? null),
              hoveredIndex: index < 0 ? null : index,
            });
          },
          onClose: stepBack,
          onDismiss: () => {
            changeSelection(null);
          },
        };

  const mapData: ExploreMap = {
    clearedSeq: state.clearedSeq,
    status: mapStatus,
    props,
    sheet,
    nearMe: state.nearMe,
    onRetry,
  };

  const onPendingFiltersChange = (next: ExploreFilters): void => {
    const live = liveRef.current;
    live.countTimer = stopTimer(live.countTimer);
    live.countTimer = setTimeout(() => {
      live.countTimer = null;
      update({ countFilters: next });
    }, COUNT_DEBOUNCE_MS);
  };

  const stopCountTimer = (): void => {
    const live = liveRef.current;
    live.countTimer = stopTimer(live.countTimer);
  };

  // A visitor's list ends by its cursor either at the end or at the most rows they read; only then is
  // every page before it full.
  const pageSize = source === 'mix' ? VISITOR_PAGE_MAX : GRID_PAGE;
  const visitor: ExploreVisitor | null = !isVisitor
    ? null
    : {
        zip: {
          status: zipHome.status,
          code: zipHome.zip,
          place: zipPlace,
          onSubmit: (text) => {
            const isZip = setVisitorZip(text);
            if (isZip) zipHome.retry();
            return isZip;
          },
          onClear: () => {
            clearVisitorZip();
            zipHome.forget();
          },
        },
        near: { isBusy: state.nearMe.status !== 'idle', onPress: onVisitorNear },
        reachedLimit:
          grid.data !== undefined &&
          !grid.hasNextPage &&
          grid.data.pages.length * pageSize >= VISITOR_LIST_MAX,
        signUpHref: signInHref(explorePathOf(office)),
      };

  const pagedStatus = isRefused ? 'ready' : pagedStatusOf(grid);
  // Still looking for a chosen kind: with no tile yet the grid is loading, and with some it reads on.
  const looking = source === 'mix' && kinds.needsMore && !isOutdated && !grid.isFetchNextPageError;
  const gridStatus: ExploreReadyData['grid']['status'] = gridFailed
    ? // A first page that failed after the screen was drawn offers its retry in the results.
      'moreFailed'
    : gridEnded
      ? 'end'
      : looking
        ? gridCells.length === 0
          ? 'loading'
          : 'loadingMore'
        : pagedStatus;

  // Without the names of the issues Explore still works; its row says that they did not load.
  const issuesFailed = issuesQuery.data === undefined && issuesQuery.isError;
  const issues = issuesQuery.data ?? (issuesFailed ? NO_ISSUES : undefined);
  const gridErrorCode = grid.isError && !isRefused ? failureCode(readApiFailure(grid.error)) : null;
  const onTopicUsed = (): void => {
    if (state.topicsUsed) return;
    storage.set('explore.topicsUsed', true);
    update({ topicsUsed: true });
  };
  const ready = (): ExploreReadyData | null =>
    issues === undefined
      ? null
      : {
          visitor,
          mode,
          issues,
          issuesFailed,
          onRetryIssues: () => {
            void issuesQuery.refetch();
          },
          viewerIssueIds,
          hearts: {
            onToggle: (issueId) => {
              onTopicUsed();
              if (viewerId === null) {
                askForAccount(
                  { kind: 'like_issue', issueId },
                  { from: 'explore', office, subject: null },
                );
                return;
              }
              setIssueLiked(viewerId, issueId, !viewerIssueIds.includes(issueId));
            },
            showsHint: !state.topicsUsed,
            failedIssueIds:
              me === null
                ? []
                : failedWith(
                    me.issues.map((issue) => issue.issueId),
                    me.id,
                    hearts,
                  ),
            onRetry: () => {
              if (viewerId !== null) retryIssueHearts(viewerId);
            },
          },
          selectedIssueId,
          filters,
          activeFilterCount: activeFilterCount(filters),
          onSelectSort: (sort) => {
            update((current) => withFilters(current, { ...current.filters, sort }));
          },
          grid: {
            items: gridCells,
            status: gridStatus,
            errorCode: gridErrorCode,
            source,
            run: gridRun,
            onEndReached: () => {
              if (isOutdated || gridEnded || !grid.hasNextPage || grid.isFetching) return;
              void grid.fetchNextPage();
            },
            onRetryMore: () => {
              void (grid.data === undefined ? grid.refetch() : grid.fetchNextPage());
            },
            onScrolled: (offset) => {
              liveRef.current.scrolled = Math.max(0, offset);
            },
            updatesReady: isOutdated || (isStandIn && standInAsks >= STAND_IN_OVER),
            isStandIn,
            state: source === 'mix' ? (mix.data?.pages.at(-1)?.state ?? null) : null,
            onShowUpdated: showUpdated,
          },
          total,
          pendingTotal,
          onPendingFiltersChange,
          filtersOpen,
          onOpenFilters: () => {
            update((current) => ({ filtersOpen: true, countFilters: current.filters }));
          },
          onCloseFilters: () => {
            stopCountTimer();
            update({ filtersOpen: false, countFilters: null });
          },
          search,
          map: mapData,
          // A visitor's place is the ZIP code they typed (D-1088).
          hasLocation: hasHome,
          setLocationHref: SET_LOCATION_HREF,
          onModeChange: (next) => {
            update({ mode: next });
          },
          onSelectIssue: (issueId) => {
            if (issueId !== null) onTopicUsed();
            // The chosen issue pressed again goes.
            update((current) => ({
              selectedIssueId: current.selectedIssueId === issueId ? null : issueId,
            }));
          },
          onSelectLevel,
          onApplyFilters: (next) => {
            if (next.level !== filters.level) forgetOffice();
            update((current) => withFilters(current, next));
          },
          onClearFilters: () => {
            stopCountTimer();
            // The order is no filter: it stays.
            update((current) =>
              withFilters(current, { ...DEFAULT_EXPLORE_FILTERS, sort: current.filters.sort }),
            );
          },
          onRefresh: () => {
            update({ updatesReady: false, standInAsks: 0 });
            void readAnew();
          },
          onHoverCell,
          markedCells: state.markedCells,
        };

  const gridState = querySource(grid);
  // A visitor has no Me to wait for.
  const issueSources = issuesFailed ? [] : [querySource(issuesQuery)];
  const sources = isVisitor ? issueSources : [meSource, ...issueSources];
  const viewState = viewStateOf(gridSeen ? sources : [...sources, gridState], ready, online);
  const drawn =
    viewState.status === 'ready' && viewState.data !== null && (me !== null || isVisitor);

  // The / default's request, taken each time Explore gains focus and once its search field is there:
  // a request made while the screen was loading had no field to land in. Never during render.
  useEffect(() => {
    if (screenFocused && takeSearchFocusRequest()) {
      update((current) => ({ focusSeq: current.focusSeq + 1 }));
    }
  }, [screenFocused, drawn]);

  if (viewState.status !== 'ready') return viewState;
  if (viewState.data === null || (me === null && !isVisitor)) return { status: 'loading' };
  // A grid that is loading its first page shows its skeleton cells, not the refreshing mark.
  const gridRefreshing = grid.data !== undefined && gridState.fetchStatus === 'fetching';
  return {
    ...viewState,
    refreshing: viewState.refreshing || gridRefreshing,
    data: viewState.data,
  };
}
