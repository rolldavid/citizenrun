import { assertNever } from '@citizenrun/shared';
import { FlashList, useFlashListContext } from '@shopify/flash-list';
import type { FlashListProps, FlashListRef, ViewToken } from '@shopify/flash-list';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactElement, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type {
  AccessibilityActionEvent,
  HostInstance,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ViewStyle,
} from 'react-native';

import { video } from '@/platform/video';
import { focusRingStyle } from '@/ui/focus';
import { isPullToRefreshSupported } from '@/ui/haptic';
import { useReducedMotion, useScreenFocused } from '@/ui/motion';
import { useShell } from '@/ui/shells/app-shell';
import { useOnReselect } from '@/ui/shells/reselect';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useShortcut } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { FeedRule } from './feed-rule';
import { ListCellLayer, ListFrameContext, ListHeadLayer, useRaisedLayer } from './list-cell-layer';
import { ListEdgeRoom, ListSideRoomProvider, useListEdgeRoom } from './list-side-room';
import { ListUnderContext } from './list-under';
import { createListVideoTracker } from './list-video';
import type { ListVideo, ListVideoTracker } from './list-video';
import { Notice } from './notice';
import { isElement } from './focus-rest';
import { useKeptPlace } from './kept-place';
import { loadGestureParts, useGestureParts } from './gesture-parts-loader';
import { useScreenTop } from './screen';
import { scrollAreaRing, useScrollAreaFocus } from './scroll-area-focus';
import { Skeleton } from './skeleton';

export function isAtTop(offsetY: number): boolean {
  return offsetY <= 1;
}

/** How many columns a list may have. */
type Columns = 1 | 2 | 3 | 4 | 5;

export type ListProps<T> = {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactElement;
  keyOf: (item: T) => string;
  /** The kind of cell an item needs: a cell is reused only for an item of its own kind. */
  typeOf?: (item: T) => string;
  /** Default 1. */
  columns?: Columns;
  /** The columns an item takes; more than `columns` is `columns`. Default 1 for every item. */
  spanOf?: (item: T, index: number) => Columns;
  /** Above the first item. */
  header?: ReactElement | null;
  /** Default 'none'. 'soft': a soft rule between rows. 'dotted': the feed's rule between cards. */
  separator?: 'none' | 'soft' | 'dotted';
  /** Drawn in place of the list when it is ready with no items: a C-EmptyState. */
  empty?: ReactElement;
  status: 'loading' | 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  /** Default 'row': the shape of the skeletons that stand in for items. */
  loadingShape?: 'card' | 'row' | 'plainRow' | 'cell';
  /**
   * The room the rows keep at each side inside the list, which its own row skeletons and its failed
   * line keep too. Default: the page's gutter. A list that stands inside the gutter gives the room
   * its rows have, so theirs is not added to the page's.
   */
  inset?: number;
  /** Drawn after the last item at 'end'. */
  end?: ReactElement | null;
  /** Called at the end of the list, and only while the status is 'ready'. */
  onEndReached?: () => void;
  onRetryMore?: () => void;
  /**
   * Refreshes the list: the screen reader's refresh action everywhere, and C-PullToRefresh where a
   * pull is a gesture of the device.
   */
  onRefresh?: () => void;
  /** The refresh is running. Default false. */
  refreshing?: boolean;
  /** The list keeps its scroll offset under this key and takes it back when it mounts again. */
  restoreKey?: string;
  onVisibleChange?: (visibleKeys: readonly string[]) => void;
  onAtTopChange?: (atTop: boolean) => void;
  scrollToTopRequest?: number;
  /**
   * Default 'top'. 'bottom': a thread of messages. The list opens at its last item and stays there
   * as items arrive while the reader is at the bottom; its paging edge is its top.
   */
  anchor?: 'top' | 'bottom';
  /** Each new value scrolls the list to its last item. */
  scrollToEndRequest?: number;
  /**
   * Of a list anchored to its bottom that is read in both directions. While `endsEarly` is true its
   * last item is not the newest: what comes after it is asked for and takes nobody along.
   */
  later?: {
    endsEarly: boolean;
    /** Asked near the last item; missing while later ones are on their way or did not come. */
    onReached: (() => void) | undefined;
    /** Under the last item: later items on their way, or that they did not come. */
    edge: ReactElement | null;
    /** The item the list opens at, a little under its top; null opens it at its end. */
    openAt: string | null;
    /** A new `seq` brings the item of that key into view. */
    show: { seq: number; key: string | null };
    /** Whether the reader is at the newest item, or as near as one that arrives still shows. */
    onAtEndChange: (atEnd: boolean) => void;
  };
  /** J and K move focus between the items, each one focusable group (DS-shortcuts). */
  keyboardItems?: boolean;
  /**
   * Default true: the list's screen focus. False keeps the cells drawn and switches J, K and
   * useListItemFocus off.
   */
  keyboardActive?: boolean;
  /** An item's video, for the one-player rule and the preload; null for an item with none. */
  videoOf?: (item: T) => ListVideo | null;
  testID: string;
};

type Status = ListProps<unknown>['status'];
type LoadingShape = NonNullable<ListProps<unknown>['loadingShape']>;

const VIDEO_VISIBILITY = { itemVisiblePercentThreshold: video.visibleThreshold };
// An item taller than the list never shows that share of itself: it is in view once it fills the
// same share of the list.
const VIDEO_COVERAGE = { viewAreaCoveragePercentThreshold: video.visibleThreshold };
// The feed tracker times its own continuous second. FlashList otherwise delays each change.
const ITEM_VISIBILITY = { itemVisiblePercentThreshold: 50, minimumViewTime: 0 };
// A message longer than twice the list never shows half of itself: it is seen once it fills half of
// the list.
const ITEM_COVERAGE = { viewAreaCoveragePercentThreshold: 50, minimumViewTime: 0 };

/**
 * A list anchored to its bottom keeps its last item in view when one arrives while the reader is
 * within this share of a viewport of the bottom.
 */
const STAYS_AT_BOTTOM_WITHIN = 0.2;
/** Where an item that is shown on request stands: this share of the list under its top. */
const SHOWN_AT = 0.3;
/** What is left in sight over the item a list opens at. */
const OPENS_UNDER = space.x6;

// The library keeps the items in view where they are when one arrives before them. At the top of a
// list that would put what arrives out of sight, above the first item.
const SHOWS_ARRIVALS = { disabled: true } as const;
// React Native makes the scroller's children real views only while the scroller has this setting. Were
// it given at the first scroll away from the top, the box that holds the items would become a real view
// in the frame that draws new items, and Android can lose it there with every item in it. So the
// scroller has the setting from its first frame, whatever the library is told. At the top it goes by
// the first view that shows: the header, whose upper edge never moves, so nothing is held in place.
const KEEPS_ITS_VIEWS = { minIndexForVisible: 0 } as const;
// An empty header would show nothing, and the items would be held where they are when it is filled.
const HEADER = { minHeight: rule.hairline } as const;

const LOADING_COUNT = 3;
const LOADING_MORE_COUNT = 2;

// The list fills its parent, which gives it a height.
const ROOT: ViewStyle = { flex: 1 };
const CLIPPED: ViewStyle = { flex: 1, overflow: 'hidden' };
const GRID: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap' };
const BETWEEN_CARDS: ViewStyle = { gap: space.feedGap };
const BETWEEN_ROWS: ViewStyle = { gap: space.x2 };
const GRID_CELL: ViewStyle = { padding: space.pip };
/** The share of a row one item takes, by the number of columns. */
const COLUMN_SHARE = { 1: '100%', 2: '50%', 3: '33.333%', 4: '25%', 5: '20%' } as const;
/** How far the shadow of a card reaches past its sides. */
const CARD_SHADOW = space.x8;
const FAILED: ViewStyle = { paddingVertical: space.x3 };

/** MO-tab-restore: the scroll offset of each list that asked for one, kept while the app runs. */
const offsets = new Map<string, number>();

export function rememberOffset(key: string, offset: number): void {
  offsets.set(key, offset);
}

export function recallOffset(key: string): number | null {
  return offsets.get(key) ?? null;
}

/** D-178: a list asks for its next page only while it is ready. */
export function canLoadMore(status: Status): boolean {
  return status === 'ready';
}

// Where a pull is a gesture, the pull's parts load as the app starts, before a list is drawn.
if (isPullToRefreshSupported()) void loadGestureParts();

const ActiveVideoContext = createContext<string | null>(null);

/** True for the one video cell this list has made active. Read by C-VideoPlayer's caller. */
export function useIsActiveVideo(videoKey: string): boolean {
  return useContext(ActiveVideoContext) === videoKey;
}

/**
 * The keyboard focus of the list cell the caller is rendered in: 'self' when the cell itself has
 * focus, 'within' when an element inside it has, null otherwise. Always null outside a C-List, in one
 * without keyboardItems and in one whose keyboardActive is false.
 */
export type ListItemFocus = 'self' | 'within' | null;

const ItemFocusContext = createContext<ListItemFocus>(null);

export function useListItemFocus(): ListItemFocus {
  return useContext(ItemFocusContext);
}

type FocusedCell = { key: string; self: boolean };

/** What a cell can be asked to do: take focus. */
type CellHost = { focus: () => void };

/** The scope's parts that never change: the cells by item key, and the key whose cell waits for focus. */
type ScopeApi = {
  /** Records the cell drawn for `key`; the returned function forgets it. */
  register: (key: string, cell: CellHost) => () => void;
  /** Focuses the cell of `key` now when it is drawn, else as soon as it is. */
  focusKey: (key: string) => void;
  /** True, once, for the cell whose key waits for focus. */
  takePending: (key: string) => boolean;
  setFocused: (update: (focused: FocusedCell | null) => FocusedCell | null) => void;
};

type ScopeState = { focused: FocusedCell | null; active: boolean };

const ScopeApiContext = createContext<ScopeApi | null>(null);
const ScopeStateContext = createContext<ScopeState>({ focused: null, active: false });

function ignoreFocusKey(): void {
  return undefined;
}

/**
 * The keyboard focus of a C-List with keyboardItems: which cell has focus, held here and never in a
 * recycled cell (D-178), and the cells by item key, so J and K can move focus. While `active` is
 * false focus is still followed, and every cell answers null.
 */
export function ListKeyboardScope({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}): JSX.Element {
  const [focused, setFocused] = useState<FocusedCell | null>(null);
  const [api] = useState<ScopeApi>(() => {
    const cells = new Map<string, CellHost>();
    let pending: string | null = null;
    return {
      register: (key, cell) => {
        cells.set(key, cell);
        return () => {
          if (cells.get(key) === cell) cells.delete(key);
        };
      },
      focusKey: (key) => {
        const cell = cells.get(key);
        if (cell === undefined) {
          pending = key;
          return;
        }
        pending = null;
        cell.focus();
      },
      takePending: (key) => {
        if (pending !== key) return false;
        pending = null;
        return true;
      },
      setFocused,
    };
  });
  return (
    <ScopeApiContext.Provider value={api}>
      <ScopeStateContext.Provider value={{ focused, active }}>
        {children}
      </ScopeStateContext.Provider>
    </ScopeApiContext.Provider>
  );
}

/**
 * The scope's focus and its mover, for C-List's keys and its tests. Outside a scope: no focus, and a
 * mover that does nothing.
 */
export function useListKeyboardScope(): {
  focused: FocusedCell | null;
  focusKey: (key: string) => void;
} {
  const api = useContext(ScopeApiContext);
  const { focused } = useContext(ScopeStateContext);
  return { focused, focusKey: api?.focusKey ?? ignoreFocusKey };
}

/**
 * One item of a C-List with keyboardItems: one focusable group (DS-focus "Groups") that adds no
 * padding, margin or ground, and tells what it holds whether it has focus.
 */
export function ListCell({
  itemKey,
  position,
  testID,
  children,
}: {
  itemKey: string;
  /** Its place in the list, from 1: what names the group (WCAG 4.1.2). */
  position: number;
  testID: string;
  children: ReactNode;
}): JSX.Element {
  const { t } = useTranslation('common');
  const api = useContext(ScopeApiContext);
  const { focused, active } = useContext(ScopeStateContext);
  const theme = useTheme();
  const ref = useRef<HostInstance>(null);

  // A recycled cell takes a new item key: it is recorded under the new key and forgotten under the
  // old, so focus meant for an item that scrolled away never lands here.
  useLayoutEffect(() => {
    const cell = ref.current;
    if (api === null || cell === null) return undefined;
    const unregister = api.register(itemKey, cell);
    if (api.takePending(itemKey)) cell.focus();
    return unregister;
  }, [api, itemKey]);

  const focus: ListItemFocus =
    active && focused?.key === itemKey ? (focused.self ? 'self' : 'within') : null;

  return (
    <View
      ref={ref}
      focusable={true}
      role="group"
      aria-label={t('ui.list.item', { position })}
      testID={testID}
      // The ring is the cell's own focus, whether or not the list answers its keys (DS-focus).
      style={focused?.key === itemKey && focused.self ? focusRingStyle(theme, radius.row) : null}
      onFocus={(event) => {
        const self = event.target === event.currentTarget;
        api?.setFocused(() => ({ key: itemKey, self }));
      }}
      onBlur={() => {
        api?.setFocused((current) => (current?.key === itemKey ? null : current));
      }}
    >
      <ItemFocusContext.Provider value={focus}>{children}</ItemFocusContext.Provider>
    </View>
  );
}

/**
 * The item J or K moves focus to: with no item focused, the first visible item (or the first); else
 * the next or the previous item, and null where there is none (K on the first, J on the last loaded).
 */
export function nextFocusIndex(
  current: number | null,
  delta: 1 | -1,
  count: number,
  firstVisible: number | null,
): number | null {
  if (current === null) return firstVisible ?? 0;
  const next = Math.min(Math.max(current + delta, 0), count - 1);
  return next === current ? null : next;
}

/** How far the list may have moved since a jump and still count as standing where it was put: less than one press of an arrow key moves it. */
const PLACE_SLACK = space.x2;

/**
 * J and K of a C-List with keyboardItems: each puts the item it reaches at the top of the list's
 * viewport with a cut (MO-cut), and focuses its cell once the cell is drawn. The last loaded items
 * cannot reach the top while the next page is on its way, because the list ends under them: as the
 * list grows, the item that still has the focus is put there again, unless the person has scrolled.
 */
function ListKeys<T>({
  listRef,
  keys,
  visibleIndices,
  enabled,
}: {
  listRef: RefObject<FlashListRef<T> | null>;
  keys: readonly string[];
  /** The indices in view, as the list last heard them. */
  visibleIndices: RefObject<{ indices: readonly number[] }>;
  enabled: boolean;
}): null {
  const { t } = useTranslation('common');
  const scope = useListKeyboardScope();
  // The last jump, and where the list stood once it was over.
  const jump = useRef<{ key: string; offset: number | null } | null>(null);
  const place = (key: string, index: number): void => {
    const made: NonNullable<typeof jump.current> = { key, offset: null };
    jump.current = made;
    const list = listRef.current;
    void Promise.resolve(list?.scrollToIndex({ index, animated: false, viewPosition: 0 })).then(
      () => {
        made.offset = list?.getAbsoluteLastScrollOffset() ?? null;
      },
    );
  };

  const count = keys.length;
  const counted = useRef(count);
  const focusedKey = scope.focused?.key;
  useEffect(() => {
    const grew = count > counted.current;
    counted.current = count;
    const last = jump.current;
    if (!grew || last === null || last.key !== focusedKey) return;
    const now = listRef.current?.getAbsoluteLastScrollOffset();
    const left =
      last.offset !== null && now !== undefined && Math.abs(now - last.offset) > PLACE_SLACK;
    const index = keys.indexOf(last.key);
    if (!left && index !== -1) place(last.key, index);
  });

  const move = (delta: 1 | -1): void => {
    const at = scope.focused === null ? -1 : keys.indexOf(scope.focused.key);
    const { indices } = visibleIndices.current;
    const firstVisible = indices.length === 0 ? null : Math.min(...indices);
    const index = nextFocusIndex(at === -1 ? null : at, delta, keys.length, firstVisible);
    if (index === null) return;
    const key = keys[index];
    if (key === undefined) return;
    place(key, index);
    scope.focusKey(key);
  };
  useShortcut(
    {
      key: 'j',
      description: t('ui.shortcuts.nextItem'),
      handler: () => {
        move(1);
      },
    },
    enabled,
  );
  useShortcut(
    {
      key: 'k',
      description: t('ui.shortcuts.previousItem'),
      handler: () => {
        move(-1);
      },
    },
    enabled,
  );
  return null;
}

type VideoPairs<T> = NonNullable<FlashListProps<T>['viewabilityConfigCallbackPairs']>;

type VideoActivation<T> = {
  activeKey: string | null;
  /** The video pair FlashList is handed, made once at the first render; null without `videoOf`. */
  pairs: VideoPairs<T> | null;
  /** Any scroll event. */
  scrolled: () => void;
  /** The end of a fling. */
  momentumEnded: () => void;
};

/**
 * PM-video, the list's rule: the items in view at the module's threshold feed one tracker per mounted
 * list, which makes the first video item in view active once the list is at rest and loads the next
 * one ahead. Without `videoOf` nothing of it runs and the video module is never reached.
 */
function useVideoActivation<T>(
  items: readonly T[],
  videoOf: ListProps<T>['videoOf'],
): VideoActivation<T> {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const tracker = useRef<ListVideoTracker | null>(null);
  // A report that arrives before the tracker exists: the library reports from its own effects.
  const early = useRef<readonly number[] | null>(null);
  const videos = useMemo(
    () => (videoOf === undefined ? null : items.map(videoOf)),
    [items, videoOf],
  );
  const latestVideos = useRef(videos);
  const hasVideo = videoOf !== undefined;
  // What each of the two measures last reported: an item is in view by either.
  const inView = useRef<{ shown: readonly number[]; filling: readonly number[] }>({
    shown: [],
    filling: [],
  });
  // React Native refuses a pairs array that changes between renders: it is made once.
  const [pairs] = useState<VideoPairs<T> | null>(() => {
    if (!hasVideo) return null;
    const heard = (measure: 'shown' | 'filling', viewableItems: ViewToken<T>[]): void => {
      const reported: number[] = [];
      for (const token of viewableItems) {
        if (token.index !== null) reported.push(token.index);
      }
      inView.current = { ...inView.current, [measure]: reported };
      const { shown, filling } = inView.current;
      const indices = [...new Set([...shown, ...filling])].sort((a, b) => a - b);
      if (tracker.current === null) {
        early.current = indices;
      } else {
        tracker.current.viewableChanged(indices);
      }
    };
    return [
      {
        viewabilityConfig: VIDEO_VISIBILITY,
        onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
          heard('shown', viewableItems);
        },
      },
      {
        viewabilityConfig: VIDEO_COVERAGE,
        onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
          heard('filling', viewableItems);
        },
      },
    ];
  });

  useEffect(() => {
    if (!hasVideo) return undefined;
    let preloaded: ListVideo | null = null;
    const created = createListVideoTracker({
      setTimer: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => {
          clearTimeout(timer);
        };
      },
      onChange: (state) => {
        setActiveKey(state.activeKey);
        const previous = preloaded;
        preloaded = state.preload;
        if (state.preload !== null) {
          if (previous?.key !== state.preload.key) {
            video.controller.preload(state.preload.key, {
              uri: state.preload.url,
              cacheKey: state.preload.key,
            });
          }
        } else if (previous !== null && previous.key !== state.activeKey) {
          // The clip loaded ahead that has just become the active one is shown, not dropped.
          video.controller.cancelPreload(previous.key);
        }
      },
    });
    tracker.current = created;
    created.setVideos(latestVideos.current ?? []);
    if (early.current !== null) {
      created.viewableChanged(early.current);
      early.current = null;
    }
    return () => {
      created.dispose();
      tracker.current = null;
      if (preloaded !== null) video.controller.cancelPreload(preloaded.key);
    };
  }, [hasVideo]);

  useEffect(() => {
    latestVideos.current = videos;
    if (videos !== null) tracker.current?.setVideos(videos);
  }, [videos]);

  return {
    activeKey,
    pairs,
    scrolled: () => {
      tracker.current?.scrolled();
    },
    momentumEnded: () => {
      tracker.current?.momentumEnded();
    },
  };
}

// Between two row cards: the row gap, with no line.
const ROW_GAP: ViewStyle = { height: space.x2 };

function SoftSeparator(): JSX.Element {
  return (
    <View
      style={ROW_GAP}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    />
  );
}

function DottedSeparator(): JSX.Element {
  return <FeedRule />;
}

function separatorOf(
  separator: NonNullable<ListProps<unknown>['separator']>,
): (() => JSX.Element) | null {
  switch (separator) {
    case 'none':
      return null;
    case 'soft':
      return SoftSeparator;
    case 'dotted':
      return DottedSeparator;
    default:
      return assertNever(separator);
  }
}

/**
 * Drawn inside the list, where the library's own layout call can be reached: hands it to the list.
 * It draws nothing.
 */
function LayoutHandle({ layoutRef }: { layoutRef: RefObject<(() => void) | null> }): null {
  const library = useFlashListContext();
  useLayoutEffect(() => {
    layoutRef.current = library?.layout ?? null;
  });
  return null;
}

/** Skeletons in the place of items: in the list's columns, and at the rows' inset where rows are. */
function Skeletons({
  shape,
  count,
  columns,
  inset,
}: {
  shape: LoadingShape;
  count: number;
  columns: Columns;
  /** The room at each side of a row. */
  inset: number;
}): JSX.Element {
  const layout = useBreakpoint();
  const cells = Array.from({ length: count }, (_, index) => index);
  return (
    <View
      style={[
        columns > 1
          ? GRID
          : shape === 'card'
            ? BETWEEN_CARDS
            : shape === 'row' || shape === 'plainRow'
              ? BETWEEN_ROWS
              : null,
        // A grid cell reaches the edges; a row keeps the list's inset; a card stands the feed gap inside
        // each edge of a phone and at the start of the feed column from medium up.
        shape === 'cell'
          ? null
          : shape === 'card'
            ? { paddingHorizontal: layout.breakpoint === 'compact' ? space.feedGap : 0 }
            : { paddingHorizontal: inset },
      ]}
    >
      {cells.map((cell) => (
        <View
          key={cell}
          style={[
            // From medium up a card is as wide as the canvas, which a short window makes narrower
            // than the feed column: its skeleton is as wide, so nothing changes width as it arrives.
            shape === 'card' && columns === 1 && layout.breakpoint !== 'compact'
              ? { width: layout.canvasWidth, maxWidth: '100%' }
              : { width: COLUMN_SHARE[columns] },
            shape === 'cell' ? GRID_CELL : null,
          ]}
        >
          <Skeleton shape={shape} />
        </View>
      ))}
    </View>
  );
}

/**
 * C-List: every long list, over FlashList (D-034) with D-178's rules: no size estimate, no key
 * inside a cell, and a next page asked for only while ready. It draws its own loading, more,
 * failed, end and empty states, keeps its scroll offset under `restoreKey`, goes back to its top
 * when its tab is chosen again, and with `videoOf` makes one video cell at a time the active one.
 * Anchored to its bottom it is a thread: it opens at its last item, stays there as items arrive
 * while the reader is at the bottom, and pages from its top.
 * Where its screen hands it a top that scrolls away (the bar of Home), it draws that above
 * everything of its own, in every state.
 */
export function List<T>({
  items,
  renderItem,
  keyOf,
  typeOf,
  columns = 1,
  spanOf,
  header,
  separator = 'none',
  empty,
  status,
  loadingShape = 'row',
  inset: givenInset,
  end,
  onEndReached,
  onRetryMore,
  onRefresh,
  refreshing = false,
  restoreKey,
  onAtTopChange,
  scrollToTopRequest,
  anchor = 'top',
  scrollToEndRequest,
  later,
  onVisibleChange,
  keyboardItems = false,
  keyboardActive = true,
  videoOf,
  testID,
}: ListProps<T>): JSX.Element {
  const layout = useBreakpoint();
  const inset = givenInset ?? layout.gutter;
  const shell = useShell();
  const theme = useTheme();
  const { t } = useTranslation(['common', 'errors']);
  const reducedMotion = useReducedMotion();
  // What the screen draws above its content and lets scroll away: null on most screens.
  const screenTop = useScreenTop();
  // What the screen lays over the list's top, and the room it takes there.
  const under = useContext(ListUnderContext);
  const covered = under?.room ?? 0;
  const top = (
    <>
      {covered > 0 ? <View style={{ height: covered }} /> : null}
      {screenTop}
    </>
  );
  const listRef = useRef<FlashListRef<T>>(null);
  const head = useRaisedLayer();
  const frame = useRef<HostInstance>(null);
  // The most room an item has asked for beside itself. A list cuts what leaves its scroller, so a
  // one-column list that is the feed column widens the scroller by that much on each side and
  // insets its content by the same: the items stay where they were, and what they draw outside
  // shows. A list of cards has the reach of a card's shadow from the start. It never takes more
  // than the shell leaves free beside the feed column, so the scroller never lies over the rail or
  // the right column.
  const [askedRoom, setAskedRoom] = useState(loadingShape === 'card' ? CARD_SHADOW : 0);
  const [ownWidth, setOwnWidth] = useState<number | null>(null);
  // From expanded the feed column and what stands beside it are one block in the middle of the room.
  const block =
    layout.feedColumnWidth + (layout.showsFeedAside ? size.columnGap + size.rightColumn : 0);
  const freeRoom =
    layout.breakpoint === 'compact'
      ? 0
      : Math.min(size.columnGap, Math.floor((layout.mainWidth - block) / 2));
  const isFeedColumn = ownWidth !== null && Math.abs(ownWidth - layout.feedColumnWidth) < 1;
  // What draws the list flush with its own edges asks for the room of a focus ring there.
  const edgeRoom = useListEdgeRoom();
  const sideRoom = Math.max(
    columns === 1 && isFeedColumn ? Math.min(askedRoom, freeRoom) : 0,
    edgeRoom,
  );
  const askSideRoom = (room: number): void => {
    setAskedRoom((current) => Math.max(current, room));
  };
  // A thread of messages: the newest item is the last, and older pages arrive before the first.
  const bottom = anchor === 'bottom';
  // MO-tab-restore: the tab this list belongs to is the one that was active when it first drew.
  const [tab] = useState(shell.active);
  // The offset to take back, until the list has been laid out with its items.
  const restore = useRef(restoreKey === undefined ? null : recallOffset(restoreKey));
  // A list hidden under a pushed screen on the web measures its items as nothing and loses its
  // offset; shown again, it takes the offset back once its items are measured again.
  const shown = useRef({ hidden: false, offset: 0 });
  // The same, in the commit that puts the list's screen back in front: the page says the list was
  // resized a frame later, and no frame at all while a transition of the page holds it. The list
  // is laid out and back at its offset before anything reads where its items stand.
  const screenFocused = useScreenFocused();
  const layOut = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    // Hidden, and its screen is in front since this commit: it is on its way back.
    const { hidden, offset } = shown.current;
    if (!screenFocused || !hidden) return;
    // The resize that follows finds the list shown, and moves nothing again.
    shown.current.hidden = false;
    if (offset <= 0) return;
    // Now, and again once its items are measured, which the layout asked for here ends with.
    restore.current = offset;
    layOut.current?.();
    listRef.current?.scrollToOffset({ offset, animated: false });
  }, [screenFocused]);
  const activation = useVideoActivation(items, videoOf);
  const drawn = status !== 'loading' && !(status === 'ready' && items.length === 0);
  const scrollNode = useCallback((): unknown => listRef.current?.getScrollableNode() ?? null, []);
  // An item the keyboard goes to is brought into view clear of what lies over the list.
  useLayoutEffect(() => {
    const host = scrollNode();
    if (isElement(host)) host.style.scrollPaddingTop = `${String(covered)}px`;
  }, [scrollNode, covered, drawn]);
  const focused = useScrollAreaFocus(scrollNode, drawn, t('ui.list.label'));
  // A pull is a gesture of phones; the refresh action is for every screen reader.
  const pull = useGestureParts(onRefresh !== undefined && isPullToRefreshSupported());
  const refreshAction =
    onRefresh === undefined
      ? {}
      : {
          accessibilityActions: [{ name: 'refresh', label: t('ui.refresh') }],
          onAccessibilityAction: (event: AccessibilityActionEvent): void => {
            if (event.nativeEvent.actionName === 'refresh') onRefresh();
          },
        };

  // What onVisibleChange was last told, and at which indices. FlashList compares viewable indices
  // only, so a card replaced at a visible index (a refresh, a hide) is reported from the new data.
  const visible = useRef<{ indices: readonly number[]; keys: readonly string[] }>({
    indices: [],
    keys: [],
  });
  useEffect(() => {
    if (onVisibleChange === undefined) return;
    const { indices, keys } = visible.current;
    const now = indices.flatMap((index) => {
      const item = items[index];
      return item === undefined ? [] : [keyOf(item)];
    });
    if (now.length === keys.length && now.every((key, at) => key === keys[at])) return;
    // In a thread pages come and go before the rows on screen, which stay where they are: what stands
    // at their numbers now is not on screen. Those that are still held are, and the library looks
    // again once it has put the rows back in their place.
    const held = bottom ? new Set(items.map(keyOf)) : null;
    const next = held === null ? now : keys.filter((key) => held.has(key));
    if (next.length !== keys.length || next.some((key, at) => key !== keys[at])) {
      visible.current = { indices: held === null ? indices : [], keys: next };
      onVisibleChange(next);
    }
  }, [bottom, items, keyOf, onVisibleChange]);

  // What each of the two measures last reported: an item is seen by either.
  const measured = useRef<{ shown: readonly ViewToken<T>[]; filling: readonly ViewToken<T>[] }>({
    shown: [],
    filling: [],
  });
  const report = (measure: 'shown' | 'filling', tokens: readonly ViewToken<T>[]): void => {
    measured.current = { ...measured.current, [measure]: tokens };
    const seen = new Map<number, string>();
    for (const { index, item } of [...measured.current.filling, ...measured.current.shown]) {
      if (index !== null) seen.set(index, keyOf(item));
    }
    const indices = [...seen.keys()].sort((a, b) => a - b);
    const keys = indices.map((index) => seen.get(index) ?? '');
    visible.current = { indices, keys };
    onVisibleChange?.(keys);
  };
  const latestReport = useRef(report);
  useEffect(() => {
    latestReport.current = report;
  });
  // The library looks at what is in view as the list scrolls. In a thread that is not enough: what
  // arrives may take the number of a line that goes, so it is asked once more after that. A thread that
  // is shorter than its list never scrolls, and the library goes on taking its last line for its top:
  // there everything is in view.
  const looksAgain = bottom && onVisibleChange !== undefined;
  const ownHeight = useRef(0);
  const contentHeight = useRef(0);
  const lookFrame = useRef(0);
  const lookAgain = (): void => {
    if (!looksAgain) return;
    cancelAnimationFrame(lookFrame.current);
    lookFrame.current = requestAnimationFrame(() => {
      lookFrame.current = requestAnimationFrame(() => {
        if (contentHeight.current === 0 || contentHeight.current > ownHeight.current) {
          listRef.current?.recomputeViewableItems();
          return;
        }
        const timestamp = Date.now();
        report(
          'shown',
          items.map((item, index) => ({
            key: keyOf(item),
            item,
            index,
            isViewable: true,
            timestamp,
          })),
        );
      });
    });
  };
  const latestLook = useRef(lookAgain);
  useEffect(() => {
    latestLook.current = lookAgain;
  });
  useEffect(() => {
    latestLook.current();
    return () => {
      cancelAnimationFrame(lookFrame.current);
    };
  }, [items, looksAgain]);
  // Of a thread alone. React Native refuses a pairs array that changes between renders.
  const [filling] = useState<VideoPairs<T> | null>(() =>
    bottom && onVisibleChange !== undefined
      ? [
          {
            viewabilityConfig: ITEM_COVERAGE,
            onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
              latestReport.current('filling', viewableItems);
            },
          },
        ]
      : null,
  );

  const wasAtTop = useRef<boolean | null>(null);
  // Whether the list rests at its top: an item that arrives before the first is then shown, where
  // a reader further down keeps the items in view where they are.
  const [restsAtTop, setRestsAtTop] = useState(
    () => restoreKey === undefined || (recallOffset(restoreKey) ?? 0) <= 0,
  );
  const lastRequest = useRef(scrollToTopRequest);
  useEffect(() => {
    if (lastRequest.current === scrollToTopRequest) return;
    lastRequest.current = scrollToTopRequest;
    if (scrollToTopRequest !== undefined)
      listRef.current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
  }, [scrollToTopRequest, reducedMotion]);
  // A list anchored to its bottom has its place at its newest item: choosing its tab again does not
  // take it to its oldest.
  useOnReselect(bottom ? null : tab, () => {
    listRef.current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
  });

  // A request to show the last item. What was just sent is often drawn a moment after the request:
  // the list goes to its end at once, and once more when the next item arrives.
  // Android runs a scroll before the drawing it still owes, so a busy phone can go to the end that was
  // there before the item: the list asks once more when two frames have been drawn.
  const lastEndRequest = useRef(scrollToEndRequest);
  // Where the reader of a list anchored to its bottom is: near its end, as near as an item that
  // arrives still takes them to it, and right at it, or on the way there. The library asks how far the
  // end is after an item is drawn, or while the list still moves to the one before it, and then takes
  // a reader at the end for one who left it. Only going up leaves it.
  const [openIndex] = useState(() => {
    const openAt = later?.openAt ?? null;
    return openAt === null ? -1 : items.findIndex((item) => keyOf(item) === openAt);
  });
  const reader = useRef({ near: openIndex === -1, resting: openIndex === -1 });
  // A page that gives the list more room takes it up by itself where there is nothing left below. It
  // tells of that scroll a frame later, when the room may be gone again. So the first scroll after the
  // list grew is no reader who went up, if it comes within two frames: later none was owed.
  const room = useRef({ height: 0, grew: false });
  const sawHeight = useCallback((height: number): boolean => {
    const grew = height > room.current.height;
    room.current = { height, grew: room.current.grew || grew };
    return grew;
  }, []);
  useLayoutEffect(() => {
    const node = bottom && drawn ? scrollNode() : null;
    // A phone's list tells of its height with the scroll itself.
    if (typeof ResizeObserver !== 'function' || !isElement(node)) return undefined;
    let lapse = 0;
    const heights = new ResizeObserver(() => {
      if (!sawHeight(node.clientHeight)) return;
      cancelAnimationFrame(lapse);
      lapse = requestAnimationFrame(() => {
        lapse = requestAnimationFrame(() => {
          room.current.grew = false;
        });
      });
    });
    heights.observe(node);
    return () => {
      heights.disconnect();
      cancelAnimationFrame(lapse);
    };
  }, [bottom, drawn, scrollNode, sawHeight]);
  const endsEarly = later?.endsEarly ?? false;
  // What is in view stays where it is while items come and go before it.
  const kept = useKeptPlace(listRef, items, keyOf, bottom && drawn, () => !reader.current.near);
  const wasAtEnd = useRef(true);
  const awaitsItem = useRef(false);
  const onAtEndChange = later?.onAtEndChange;
  // The end of what is read is the end of the list only where nothing comes after it.
  const place = (next: { near: boolean; resting: boolean }): void => {
    reader.current = endsEarly ? { near: false, resting: false } : next;
    if (reader.current.near === wasAtEnd.current) return;
    wasAtEnd.current = reader.current.near;
    if (!reader.current.near) awaitsItem.current = false;
    onAtEndChange?.(reader.current.near);
  };
  const lastItem = items.at(-1);
  const lastKey = lastItem === undefined ? null : keyOf(lastItem);
  const drawnKey = useRef(lastKey);
  /** The last item as the list last moved. */
  const scrolledKey = useRef(lastKey);
  // The library has drawn the first items: until then it alone puts the list at its end.
  const opened = useRef(false);
  const stayAtEnd = (): void => {
    if (!bottom || !opened.current || shown.current.hidden) return;
    reader.current.resting = true;
    listRef.current?.scrollToEnd({ animated: !reducedMotion });
  };
  const contentResized = (_width: number, height: number): void => {
    contentHeight.current = height;
    lookAgain();
    // Everything is in view, so the end is too.
    if (later !== undefined && height <= ownHeight.current) place({ near: true, resting: true });
    const arrived = drawnKey.current !== lastKey;
    drawnKey.current = lastKey;
    // An older item that takes another height moves nobody who has gone up, however little.
    if (arrived ? reader.current.near : reader.current.resting) stayAtEnd();
  };
  // The library tells once that the top was reached. Where a list that had ended there goes on after all,
  // what is above is asked for without another scroll.
  const reachedEnd = useRef(false);
  const startReached = (): void => {
    reachedEnd.current = status === 'end';
    if (canLoadMore(status)) onEndReached?.();
  };
  useEffect(() => {
    if (!canLoadMore(status) || !reachedEnd.current) return;
    reachedEnd.current = false;
    onEndReached?.();
  }, [status, onEndReached]);
  const itemCount = useRef(items.length);
  const endFrame = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(endFrame.current);
    },
    [],
  );
  useEffect(() => {
    const goToEnd = (): void => {
      const go = (): void => {
        listRef.current?.scrollToEnd({ animated: !reducedMotion });
      };
      go();
      cancelAnimationFrame(endFrame.current);
      endFrame.current = requestAnimationFrame(() => {
        endFrame.current = requestAnimationFrame(go);
      });
    };
    const grew = items.length > itemCount.current;
    itemCount.current = items.length;
    if (lastEndRequest.current !== scrollToEndRequest) {
      lastEndRequest.current = scrollToEndRequest;
      if (scrollToEndRequest !== undefined) {
        reader.current = { near: true, resting: true };
        awaitsItem.current = !grew;
        goToEnd();
      }
      return;
    }
    if (grew && awaitsItem.current) {
      awaitsItem.current = false;
      goToEnd();
    }
  }, [scrollToEndRequest, items.length, reducedMotion]);

  // An item that is asked for is shown as soon as the list holds it.
  const showSeq = later?.show.seq ?? 0;
  const shownSeq = useRef(showSeq);
  useEffect(() => {
    const key = later?.show.key ?? null;
    if (shownSeq.current === showSeq) return;
    const index = items.findIndex((item) => keyOf(item) === key);
    if (index === -1) return;
    shownSeq.current = showSeq;
    reader.current = { near: false, resting: false };
    void listRef.current?.scrollToIndex({
      index,
      animated: !reducedMotion,
      viewPosition: SHOWN_AT,
    });
  }, [showSeq, later?.show.key, items, keyOf, reducedMotion]);

  if (status === 'loading') {
    return (
      <View style={CLIPPED} testID={testID} {...refreshAction}>
        {top}
        <Skeletons shape={loadingShape} count={LOADING_COUNT} columns={columns} inset={inset} />
      </View>
    );
  }
  if (status === 'ready' && items.length === 0) {
    return (
      <View style={ROOT} testID={testID} {...refreshAction}>
        {top}
        {empty}
      </View>
    );
  }

  // What stands at the list's paging edge: after the last item, or before the first item of a list
  // anchored to its bottom.
  const pagingEdge = (): ReactElement | null => {
    switch (status) {
      case 'ready':
        return null;
      case 'loadingMore':
        return (
          <Skeletons
            shape={loadingShape}
            count={LOADING_MORE_COUNT}
            columns={columns}
            inset={inset}
          />
        );
      case 'moreFailed':
        return (
          <View style={[FAILED, { paddingHorizontal: inset }]}>
            <Notice
              kind="error"
              text={t('errors:generic')}
              {...(onRetryMore === undefined
                ? {}
                : {
                    action: {
                      label: t('ui.retry'),
                      onPress: onRetryMore,
                      testID: `${testID}-retry-more`,
                    },
                  })}
            />
          </View>
        );
      case 'end':
        return end ?? null;
      default:
        return assertNever(status);
    }
  };

  const restingHead = bottom ? null : HEADER;
  const list = (
    <FlashList
      ref={listRef}
      data={items}
      renderItem={({ item, index }) =>
        keyboardItems ? (
          <ListCell itemKey={keyOf(item)} position={index + 1} testID={`${testID}-cell`}>
            {renderItem(item, index)}
          </ListCell>
        ) : (
          renderItem(item, index)
        )
      }
      keyExtractor={keyOf}
      CellRendererComponent={ListCellLayer}
      {...(typeOf === undefined ? {} : { getItemType: typeOf })}
      numColumns={columns}
      {...(spanOf === undefined
        ? {}
        : {
            overrideItemLayout: (layout: { span?: number }, item: T, index: number): void => {
              // Never more columns than the list has.
              layout.span = Math.min(spanOf(item, index), columns);
            },
          })}
      {...(pull === null ? {} : { renderScrollComponent: pull.PullScrollView })}
      {...(sideRoom > 0 ? { contentContainerStyle: { paddingHorizontal: sideRoom } } : {})}
      ListHeaderComponent={
        <>
          <LayoutHandle layoutRef={layOut} />
          {top}
          {bottom ? pagingEdge() : null}
          <ListHeadLayer raise={head.raise}>{header}</ListHeadLayer>
        </>
      }
      ListHeaderComponentStyle={head.raised === null ? restingHead : [restingHead, head.raised]}
      ListFooterComponent={bottom ? (later?.edge ?? null) : pagingEdge()}
      {...(openIndex === -1
        ? {}
        : {
            initialScrollIndex: openIndex,
            initialScrollIndexParams: { viewOffset: -OPENS_UNDER },
          })}
      ItemSeparatorComponent={separatorOf(separator)}
      {...(bottom
        ? {
            // The first frame shows the last item; an older page leaves the items in view where
            // they are; an item that arrives while the reader is at the bottom stays in view.
            maintainVisibleContentPosition: {
              startRenderingFromBottom: true,
              // The library would take the reader along with a later page too: there the list alone
              // decides who stays at the end.
              ...(later === undefined
                ? {
                    autoscrollToBottomThreshold: STAYS_AT_BOTTOM_WITHIN,
                    animateAutoScrollToBottom: !reducedMotion,
                  }
                : {}),
            },
            ...(endsEarly && later?.onReached !== undefined
              ? { onEndReached: later.onReached }
              : {}),
            // Asked for a view ahead: who reads on seldom sees that something loads.
            onStartReachedThreshold: 1,
            onStartReached: startReached,
            onLoad: (): void => {
              opened.current = true;
            },
            onContentSizeChange: contentResized,
          }
        : {
            ...(restsAtTop ? { maintainVisibleContentPosition: SHOWS_ARRIVALS } : {}),
            onEndReached: (): void => {
              if (canLoadMore(status)) onEndReached?.();
            },
          })}
      viewabilityConfig={ITEM_VISIBILITY}
      onViewableItemsChanged={
        // J and K start from the first item in view.
        onVisibleChange === undefined && !keyboardItems
          ? null
          : ({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
              report('shown', viewableItems);
            }
      }
      {...(filling === null && activation.pairs === null
        ? {}
        : { viewabilityConfigCallbackPairs: filling ?? activation.pairs ?? [] })}
      scrollEventThrottle={16}
      onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        const pending = restore.current;
        if (pending !== null && Math.abs(contentOffset.y - pending) < 1) restore.current = null;
        // A list that is not displayed measures nothing, and until it is back where it was left its
        // offset is not one to keep.
        if (!shown.current.hidden && layoutMeasurement.height > 0 && restore.current === null) {
          if (bottom) {
            const below = contentSize.height - contentOffset.y - layoutMeasurement.height;
            sawHeight(layoutMeasurement.height);
            const isHigher = contentOffset.y < shown.current.offset;
            // With new items, and with more room, it is the library or the page that takes it up.
            const isOwn = room.current.grew || scrolledKey.current !== lastKey;
            const wentUp = isHigher && !isOwn;
            const wasMoved = isHigher && isOwn;
            room.current.grew = false;
            scrolledKey.current = lastKey;
            const { near, resting } = reader.current;
            place({
              near: below <= STAYS_AT_BOTTOM_WITHIN * layoutMeasurement.height || (near && !wentUp),
              resting: below <= 1 || (resting && !wentUp),
            });
            // Where its height is the same as before, the list hears of no new one that would take it back.
            if (wasMoved && below > 1 && reader.current.near) stayAtEnd();
          }
          shown.current.offset = contentOffset.y;
          kept.look();
          const atTop = isAtTop(contentOffset.y);
          if (atTop !== wasAtTop.current) {
            wasAtTop.current = atTop;
            setRestsAtTop(atTop);
            onAtTopChange?.(atTop);
          }
          if (restoreKey !== undefined) {
            rememberOffset(restoreKey, contentOffset.y);
          }
          under?.onScroll(contentOffset.y, contentSize.height - layoutMeasurement.height);
        }
        activation.scrolled();
      }}
      onMomentumScrollEnd={activation.momentumEnded}
      overrideProps={{
        ...(!bottom && restsAtTop ? { maintainVisibleContentPosition: KEEPS_ITS_VIEWS } : {}),
        ...(focused ? { style: scrollAreaRing(theme, focused) } : {}),
      }}
      onCommitLayoutEffect={() => {
        // Before the first paint of the items, so the list opens where it was left.
        const offset = restore.current;
        if (offset === null) {
          if (!shown.current.hidden) kept.settle();
          return;
        }
        restore.current = null;
        if (offset > 0) listRef.current?.scrollToOffset({ offset, animated: false });
      }}
      showsVerticalScrollIndicator={false}
    />
  );

  const pulled =
    pull === null || onRefresh === undefined ? (
      list
    ) : (
      <pull.ListPull onRefresh={onRefresh} refreshing={refreshing} testID={`${testID}-pull`}>
        {list}
      </pull.ListPull>
    );

  return (
    <View
      ref={frame}
      style={sideRoom > 0 ? [ROOT, { marginHorizontal: -sideRoom }] : ROOT}
      testID={testID}
      onLayout={(event: LayoutChangeEvent) => {
        if (wasAtTop.current === null) {
          wasAtTop.current = true;
          onAtTopChange?.(true);
        }
        const { height } = event.nativeEvent.layout;
        const hidden = height === 0;
        // Its width without the room it has taken: what its column gives it.
        if (!hidden) setOwnWidth(event.nativeEvent.layout.width - 2 * sideRoom);
        const back = shown.current.hidden && !hidden;
        shown.current.hidden = hidden;
        const { offset } = shown.current;
        if (!back || offset <= 0) {
          // The keyboard, or a composer that grows, takes room from the list's end.
          const resized = !hidden && height !== ownHeight.current;
          if (!hidden) ownHeight.current = height;
          if (resized) lookAgain();
          if (resized && reader.current.near) stayAtEnd();
          return;
        }
        // Now, and again once its items are measured, before they are painted.
        restore.current = offset;
        listRef.current?.scrollToOffset({ offset, animated: false });
      }}
      {...refreshAction}
    >
      <ListFrameContext.Provider value={frame}>
        <ListSideRoomProvider onAsk={askSideRoom}>
          {/* The room asked for is this list's: a list inside one of its items keeps none. */}
          <ListEdgeRoom room={0}>
            <ActiveVideoContext.Provider value={activation.activeKey}>
              {keyboardItems ? (
                <ListKeyboardScope active={keyboardActive}>
                  {pulled}
                  <ListKeys
                    listRef={listRef}
                    keys={items.map(keyOf)}
                    visibleIndices={visible}
                    enabled={keyboardActive && items.length > 0}
                  />
                </ListKeyboardScope>
              ) : (
                pulled
              )}
            </ActiveVideoContext.Provider>
          </ListEdgeRoom>
        </ListSideRoomProvider>
      </ListFrameContext.Provider>
    </View>
  );
}
