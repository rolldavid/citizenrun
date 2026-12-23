// SCR-explore: the view-model the Explore screen draws.
import type {
  CandidacyView,
  ErrorCode,
  GeoSuggestion,
  Issue,
  Level,
  OfficeSummary,
  PostView,
  ZipPlace,
} from '@citizenrun/shared';

import type {
  Href,
  OfficeEntry,
  Paged,
  PersonEntry,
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
  minImpact: 25 | 51 | null;
  minEase: 34 | 67 | null;
  sort: 'opportunity' | 'impact' | 'ease' | 'pay' | 'deadline';
};

/** The three sorts a chip under the issue chips sets (D-943 item 4). */
export type ExploreSortChip = 'ease' | 'impact' | 'pay';

export const DEFAULT_EXPLORE_FILTERS: ExploreFilters = {
  scope: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithin: null,
  minImpact: null,
  minEase: null,
  sort: 'opportunity',
};

export type ExploreCell =
  | { kind: 'office'; office: OfficeEntry } // SCR-explore
  | { kind: 'post'; post: PostView; href: Href } // SCR-explore: a post cell, '/p/<id>'
  | { kind: 'candidate'; candidacy: CandidacyView; office: OfficeSummary; href: Href }; // SCR-explore: '/c/<slug>'

export type ExploreSearch = {
  active: boolean; // focused || text.trim() !== ''
  focusSeq: number; // SCR-explore: raised by one each time Explore takes the / default's request
  status: 'idle' | 'loading' | 'ready' | 'error';
  places: readonly { id: string; label: string; kind: GeoSuggestion['kind'] }[];
  offices: readonly OfficeEntry[];
  people: readonly PersonEntry[]; // SCR-explore: the People rows, in the API's order
  users: readonly UserEntry[]; // SCR-explore: the Accounts rows, in the API's order
  onQueryChange: (text: string) => void;
  onFocusChange: (focused: boolean) => void;
  onSelectPlace: (id: string) => void;
  onOpenOffice: (officeId: string) => void;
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
  /** The rows could not be read. */
  failed: boolean;
  /** 'all': rows are held back; 'next': the server has more; null: every row is shown. */
  more: 'all' | 'next' | null;
  onToggle: () => void;
  onMore: () => void;
  /** Reads the rows again after a failure. */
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
  place: { name: string | null; officeCount: number | null; position: number; of: number } | null;
  /** The place's offices by level; null where the sheet lists one district's offices. */
  byLevel: ExplorePlace | null;
  /** Whether a filter narrows what the sheet lists. */
  filtered: boolean;
  offices: Paged<OfficeEntry>;
  errorCode: ErrorCode | null; // the first page's failure; null otherwise
  onRetry: () => void; // reads the first page again
  onSwipePlace: (direction: 'next' | 'previous') => void;
  onHoverOffice: (officeId: string | null) => void;
  onClose: () => void;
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
    place: ZipPlace | null; // set while 'ready'; always approximate, and the screen says so
    onSubmit: (text: string) => boolean; // false when the text is not a ZIP code; nothing changes then
    onClear: () => void; // back to the whole nation
  };
  reachedLimit: boolean; // the list ended at VISITOR_LIST_MAX, not because there is no more
  signUpHref: Href; // back to Explore after sign-up
};

export type ExploreReadyData = {
  visitor: ExploreVisitor | null; // null for a signed-in person
  mode: 'grid' | 'map';
  issues: readonly Issue[];
  viewerIssueIds: readonly string[];
  selectedIssueId: string | null; // null: "My issues"
  filters: ExploreFilters;
  activeFilterCount: number;
  sortChip: {
    selected: ExploreSortChip | null; // filters.sort when it is one of the three, else null
    onSelect: (sort: ExploreSortChip) => void; // sets filters.sort, the filter sheet's one sort; the selected chip sets 'opportunity'
  };
  grid: Paged<ExploreCell> & { source: 'mix' | 'offices' };
  total: number | null; // D-518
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
  onSelectIssue: (issueId: string | null) => void;
  onApplyFilters: (filters: ExploreFilters) => void;
  onClearFilters: () => void;
  onRefresh: () => void;
};

export type ExploreViewModel = ViewState<ExploreReadyData>;
