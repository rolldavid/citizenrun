// SCR-explore: the view-model the Explore screen draws.
import type {
  CandidacyView,
  ErrorCode,
  ExplorePhase,
  GeoSuggestion,
  Issue,
  Level,
  OfficeSort,
  OfficeSummary,
  PostView,
  ZipPlace,
} from '@citizenrun/shared';

import type {
  Href,
  OfficeEntry,
  Paged,
  PersonEntry,
  PersonOffice,
  UserEntry,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { OfficeMapProps } from '../map/office-map.types';

export type ExploreFilters = {
  scope: 'mine' | 'state' | 'nation' | null; // null: the API's default
  minPayCents: 1000000 | 4000000 | 8000000 | null;
  fitsDayJob: boolean;
  maxHours: 10 | 20 | 40 | null;
  deadlineWithin: 30 | 90 | null;
  /** Only offices whose seat is known to be open. False asks nothing: a seat nobody knows of may be open. */
  openSeat: boolean;
  /** Only offices whose next vote is known and within this many days. */
  voteWithin: 30 | 90 | 180 | null;
  minImpact: 25 | 51 | null;
  minEase: 34 | 67 | null;
  /** Only offices of this level; null for all. */
  level: Level | null;
  /** The kinds of tile the mixed grid draws; one at least is on. */
  show: Readonly<Record<ExploreKind, boolean>>;
  sort: OfficeSort;
};

/** What a tile of the grid is about. */
export type ExploreKind = 'office' | 'candidate' | 'post';

export type ExploreSort = ExploreFilters['sort'];

export const DEFAULT_EXPLORE_FILTERS: ExploreFilters = {
  scope: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithin: null,
  openSeat: false,
  voteWithin: null,
  minImpact: null,
  minEase: null,
  level: null,
  show: { office: true, candidate: true, post: true },
  sort: 'opportunity',
};

/** `phase`: the part of the list the cell stands in; left out where the answer does not say it. */
export type ExploreCell = { phase?: ExplorePhase } & (
  | { kind: 'office'; office: OfficeEntry } // SCR-explore
  | { kind: 'post'; post: PostView; href: Href } // SCR-explore: a post cell, '/p/<id>'
  | { kind: 'candidate'; candidacy: CandidacyView; office: OfficeSummary; href: Href } // SCR-explore: '/c/<slug>'
);

/** A person among the results, with the office they hold or run for; null where neither is known. */
export type FoundPerson = PersonEntry & { office: PersonOffice | null };

/** A kind of result the API answers. */
export type SearchKind = 'offices' | 'people' | 'accounts';

export type ExploreSearch = {
  active: boolean; // focused || text.trim() !== ''
  focusSeq: number; // SCR-explore: raised by one each time Explore takes the / default's request
  status: 'idle' | 'loading' | 'ready' | 'error';
  /**
   * The text, without the space round it, that the status and every row below belong to; null while
   * a part of the answer is still that of an earlier text, or is on its way.
   */
  answeredText: string | null;
  places: readonly { id: string; label: string; kind: GeoSuggestion['kind'] }[];
  offices: readonly OfficeEntry[];
  people: readonly FoundPerson[]; // SCR-explore: the People rows, in the API's order
  users: readonly UserEntry[]; // SCR-explore: the Accounts rows, in the API's order
  /** The kind of each office, person and account in the API's order, so a person can lead the offices. */
  order: readonly SearchKind[];
  onQueryChange: (text: string) => void;
  onFocusChange: (focused: boolean) => void;
  onSelectPlace: (id: string) => void;
  onOpenOffice: (officeId: string) => void;
  /** Asks again after 'error'. */
  onRetry: () => void;
  onClose: () => void;
};

/** One level of government among a place's offices (D-1087). */
export type ExplorePlaceGroup = {
  level: Level;
  /** The offices of the level under the filters. */
  count: number;
  /** Of these, the offices whose district has no boundary of its own. */
  approximate: number;
  open: boolean;
  /** The rows shown now: the first three, or every row read. */
  offices: readonly OfficeEntry[];
  loading: boolean;
  /** The first rows could not be read. */
  failed: boolean;
  /** The rows after those shown could not be read; those shown stay. */
  moreFailed: boolean;
  /** 'all': one press shows as many as `count` says; 'next': there are more; null: every row is shown. */
  more: 'all' | 'next' | null;
  onToggle: () => void;
  onMore: () => void;
  /** Reads what failed again: the first rows, or the page after those shown. */
  onRetry: () => void;
};

/** The offices of a state, a county, a city or a township, by level. */
export type ExplorePlace = {
  /** 'error': the counts could not be read; the sheet says so and offers `onRetry`. */
  status: 'loading' | 'ready' | 'error';
  /** Why the counts could not be read; null otherwise. */
  errorCode: ErrorCode | null;
  /** The place's own level; null until it is read. */
  level: Level | null;
  total: number;
  /** False: the districts that cover the place are still being worked out, and the counts are not whole. */
  complete: boolean;
  /** The groups with an office, the place's own level first. */
  groups: readonly ExplorePlaceGroup[];
  onRetry: () => void;
};

export type ExploreMapSheet = {
  /** `of`: the offices of the place; null where only a part of them is read and nothing counts them. */
  place: {
    name: string | null;
    officeCount: number | null;
    position: number;
    of: number | null;
  } | null;
  /** What the place's number on the map said its list holds; shown until the list answers. */
  listCount?: number | null;
  /** The larger place one step back; null where that step is the whole map. */
  back?: string | null;
  /** The place's offices by level; null where the sheet lists one district's offices. */
  byLevel: ExplorePlace | null;
  /** Whether a filter besides the level narrows what the sheet lists. */
  filtered: boolean;
  /** The order the sheet lists them in. */
  sort: ExploreSort;
  /** The sheet lists votes to come: each row says the day of its vote. */
  byVote: boolean;
  /** The one level the sheet lists; null for every level. */
  level: Level | null;
  /** Every level again, with the place still selected. */
  onShowAllLevels: () => void;
  offices: Paged<OfficeEntry>;
  /** How many offices the list itself says it has, while more are to come than are shown; null otherwise. */
  listTotal?: number | null;
  errorCode: ErrorCode | null; // the first page's failure; null otherwise
  onRetry: () => void; // reads the first page again
  onSwipePlace: (direction: 'next' | 'previous') => void;
  onHoverOffice: (officeId: string | null) => void;
  onClose: () => void; // one step back
  onDismiss?: () => void; // the sheet was dragged away: nothing is chosen and the camera stays
};

export type ExploreMap = {
  clearedSeq: number;
  status: 'loading' | 'ready' | 'error' | 'unsupported';
  props: Omit<OfficeMapProps, 'ref' | 'testID' | 'insets' | 'wide'> | null;
  sheet: ExploreMapSheet | null; // null: nothing selected
  nearMe: {
    status: 'idle' | 'asking' | 'locating';
    failure: 'denied' | 'blocked' | 'services_off' | 'failed' | 'outside_us' | 'not_covered' | null;
  };
  onRetry: () => void; // refetches MapMeta and Coverage
};

/** What only a visitor with no account has on Explore (D-1088). */
export type ExploreVisitor = {
  zip: {
    // 'unknown': we hold no place for the code; 'failed': the request failed, with onSubmit to try again
    status: 'none' | 'looking' | 'ready' | 'unknown' | 'failed';
    code: string | null; // the code typed, for the screen's words alone; null while 'none'
    place: ZipPlace | null; // set while 'ready'; always approximate, and the screen says so
    onSubmit: (text: string) => boolean; // false when the text is not a ZIP code; nothing changes then
    onClear: () => void; // back to the whole nation
  };
  /** Where the visitor is, by their device: asked for by a press alone, and shown as its ZIP code. */
  near: { isBusy: boolean; onPress: () => void };
  reachedLimit: boolean; // the list ended at VISITOR_LIST_MAX, not because there is no more
  signUpHref: Href; // back to Explore after sign-up
};

export type ExploreReadyData = {
  visitor: ExploreVisitor | null; // null for a signed-in person
  mode: 'grid' | 'map';
  issues: readonly Issue[]; // empty while `issuesFailed`
  /** The issues could not be read: that says nothing of what the person likes. */
  issuesFailed: boolean;
  onRetryIssues: () => void;
  /** What the person likes, with what they have pressed since. It orders the opening list and filters nothing. */
  viewerIssueIds: readonly string[];
  hearts: {
    /** Likes an issue or takes the like back; asks a visitor for an account. Never touches the filter. */
    onToggle: (issueId: string) => void;
    /** Until a heart has been pressed on this device. */
    showsHint: boolean;
    /** The issues whose last press was not saved. */
    failedIssueIds: readonly string[];
    onRetry: () => void;
  };
  selectedIssueId: string | null; // null: all issues
  filters: ExploreFilters;
  activeFilterCount: number; // the filters set; the sort is no filter
  onSelectSort: (sort: ExploreSort) => void;
  grid: Paged<ExploreCell> & {
    source: 'mix' | 'offices';
    /** A new number for each new choice or answered ZIP code: the grid starts from its top with it. */
    run: number;
    /** Why the last read failed, while what was read before stays; null otherwise. */
    errorCode: ErrorCode | null;
    onScrolled: (offset: number) => void;
    /** The likes have changed since the list on screen was read, and the person has read on in it. */
    updatesReady: boolean;
    /** The list on screen begins with everyone's first page, given while the person's own could not be read. */
    isStandIn: boolean;
    /** The state whose offices the phase `state` holds; null where the answer names none. */
    state: string | null;
    onShowUpdated: () => void;
  };
  /** The offices the heading counts: the list's own total, or the districts' behind the mixed grid (D-518). */
  total: number | null;
  pendingTotal: number | null; // D-518
  onPendingFiltersChange: (filters: ExploreFilters) => void;
  filtersOpen: boolean;
  onOpenFilters: () => void;
  onCloseFilters: () => void;
  search: ExploreSearch;
  map: ExploreMap;
  hasLocation: boolean;
  setLocationHref: Href;
  onModeChange: (mode: 'grid' | 'map') => void;
  /** Null for all issues; the chosen issue once more takes the filter off. */
  onSelectIssue: (issueId: string | null) => void;
  /** The one level of Explore (D-1142): the map's buttons and Filters both choose it; null for All. */
  onSelectLevel: (level: Level | null) => void;
  onApplyFilters: (filters: ExploreFilters) => void;
  onClearFilters: () => void;
  onRefresh: () => void;
  /** The pointer or the focus is on an office's or a candidate's tile, by the tile's id: the map marks its district. */
  onHoverCell: (cellId: string | null) => void;
  /** The cells whose district is under the pointer on the map beside the grid. */
  markedCells: readonly string[];
};

export type ExploreViewModel = ViewState<ExploreReadyData>;
