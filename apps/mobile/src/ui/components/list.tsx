import { assertNever } from '@citizenrun/shared';
import { FlashList } from '@shopify/flash-list';
import type { FlashListProps, FlashListRef, ViewToken } from '@shopify/flash-list';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactElement, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type {
  AccessibilityActionEvent,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ViewStyle,
} from 'react-native';

import { video } from '@/platform/video';
import { focusRingStyle } from '@/ui/focus';
import { isPullToRefreshSupported } from '@/ui/haptic';
import { useReducedMotion } from '@/ui/motion';
import { useShell } from '@/ui/shells/app-shell';
import { useOnReselect } from '@/ui/shells/reselect';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, space } from '@/ui/tokens';

import { FeedRule } from './feed-rule';
import { createListVideoTracker } from './list-video';
import type { ListVideo, ListVideoTracker } from './list-video';
import { Notice } from './notice';
import { loadGestureParts, useGestureParts } from './gesture-parts-loader';
import { useScreenTop } from './screen';
import { Skeleton } from './skeleton';

export function isAtTop(offsetY: number): boolean {
  return offsetY <= 1;
}

export type ListProps<T> = {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactElement;
  keyOf: (item: T) => string;
  /** The kind of cell an item needs: a cell is reused only for an item of its own kind. */
  typeOf?: (item: T) => string;
  /** Default 1. */
  columns?: 1 | 2 | 3;
  /** The columns an item takes; more than `columns` is `columns`. Default 1 for every item. */
  spanOf?: (item: T, index: number) => 1 | 2 | 3;
  /** Above the first item. */
  header?: ReactElement | null;
  /** Default 'none'. 'soft': a soft rule between rows. 'dotted': the feed's rule between cards. */
  separator?: 'none' | 'soft' | 'dotted';
  /** Drawn in place of the list when it is ready with no items: a C-EmptyState. */
  empty?: ReactElement;
  status: 'loading' | 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  /** Default 'row': the shape of the skeletons that stand in for items. */
  loadingShape?: 'card' | 'row' | 'cell';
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
  /** Not read yet. */
  keyboardItems?: boolean; // DS-shortcuts
  /** Not read yet. */
  keyboardActive?: boolean;
  /** An item's video, for the one-player rule and the preload; null for an item with none. */
  videoOf?: (item: T) => ListVideo | null;
  testID: string;
};

type Status = ListProps<unknown>['status'];
type LoadingShape = NonNullable<ListProps<unknown>['loadingShape']>;

const VIDEO_VISIBILITY = { itemVisiblePercentThreshold: video.visibleThreshold };
// The feed tracker times its own continuous second. FlashList otherwise delays each change.
const ITEM_VISIBILITY = { itemVisiblePercentThreshold: 50, minimumViewTime: 0 };

/**
 * A list anchored to its bottom keeps its last item in view when one arrives while the reader is
 * within this share of a viewport of the bottom.
 */
const STAYS_AT_BOTTOM_WITHIN = 0.2;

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
const COLUMN_SHARE = { 1: '100%', 2: '50%', 3: '33.333%' } as const;
const FAILED: ViewStyle = { paddingVertical: space.x3 };
/**
 * The scroll element fills the box that clips it, so its focus ring is drawn inside its edge, with the
 * ring's gap between the two.
 */
const RING_INSET = -(rule.focus + rule.focusGap);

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
  // React Native refuses a pairs array that changes between renders: it is made once.
  const [pairs] = useState<VideoPairs<T> | null>(() =>
    hasVideo
      ? [
          {
            viewabilityConfig: VIDEO_VISIBILITY,
            onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
              const indices: number[] = [];
              for (const token of viewableItems) {
                if (token.index !== null) indices.push(token.index);
              }
              if (tracker.current === null) {
                early.current = indices;
              } else {
                tracker.current.viewableChanged(indices);
              }
            },
          },
        ]
      : null,
  );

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

/** An element whose attributes and focus can be reached from code: the web's is one, a phone's view is not. */
type FocusHost = {
  setAttribute: (name: string, value: string) => void;
  addEventListener: (type: 'focus' | 'blur', listener: () => void) => void;
  removeEventListener: (type: 'focus' | 'blur', listener: () => void) => void;
};

function isFocusHost(host: unknown): host is FocusHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'setAttribute' in host &&
    typeof host.setAttribute === 'function' &&
    'addEventListener' in host &&
    typeof host.addEventListener === 'function' &&
    'removeEventListener' in host &&
    typeof host.removeEventListener === 'function'
  );
}

/**
 * The keyboard reaches a list on the web as it reaches any scrolling region: its scroll element is a
 * Tab stop, a named group, whose arrow and page keys scroll it, with the focus ring while it has
 * focus. A list whose rows hold no control could not be scrolled from the keyboard otherwise. A
 * phone's scroll view has no attributes and is left as it is. True while the element has focus.
 */
function useKeyboardScroll<T>(
  listRef: RefObject<FlashListRef<T> | null>,
  drawn: boolean,
  label: string,
): boolean {
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    if (!drawn) return undefined;
    const host: unknown = listRef.current?.getScrollableNode();
    if (!isFocusHost(host)) return undefined;
    host.setAttribute('tabindex', '0');
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', label);
    const focus = (): void => {
      setFocused(true);
    };
    const blur = (): void => {
      setFocused(false);
    };
    host.addEventListener('focus', focus);
    host.addEventListener('blur', blur);
    return () => {
      host.removeEventListener('focus', focus);
      host.removeEventListener('blur', blur);
      setFocused(false);
    };
  }, [listRef, drawn, label]);
  return focused;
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

/** Skeletons in the place of items: in the list's columns, and at the gutter where rows are. */
function Skeletons({
  shape,
  count,
  columns,
}: {
  shape: LoadingShape;
  count: number;
  columns: 1 | 2 | 3;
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
            : shape === 'row'
              ? BETWEEN_ROWS
              : null,
        // A grid cell reaches the edges; a row keeps the gutter; a card stands the feed gap inside
        // each edge of a phone and fills the feed column from medium up.
        shape === 'cell'
          ? null
          : shape === 'card'
            ? { paddingHorizontal: layout.breakpoint === 'compact' ? space.feedGap : 0 }
            : { paddingHorizontal: layout.gutter },
      ]}
    >
      {cells.map((cell) => (
        <View
          key={cell}
          style={[{ width: COLUMN_SHARE[columns] }, shape === 'cell' ? GRID_CELL : null]}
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
  onVisibleChange,
  videoOf,
  testID,
}: ListProps<T>): JSX.Element {
  const layout = useBreakpoint();
  const shell = useShell();
  const theme = useTheme();
  const { t } = useTranslation(['common', 'errors']);
  const reducedMotion = useReducedMotion();
  // What the screen draws above its content and lets scroll away: null on most screens.
  const top = useScreenTop();
  const listRef = useRef<FlashListRef<T>>(null);
  // A thread of messages: the newest item is the last, and older pages arrive before the first.
  const bottom = anchor === 'bottom';
  // MO-tab-restore: the tab this list belongs to is the one that was active when it first drew.
  const [tab] = useState(shell.active);
  // The offset to take back, until the list has been laid out with its items.
  const restore = useRef(restoreKey === undefined ? null : recallOffset(restoreKey));
  // A list hidden under a pushed screen on the web measures its items as nothing and loses its
  // offset; shown again, it takes the offset back once its items are measured again.
  const shown = useRef({ hidden: false, offset: 0 });
  const activation = useVideoActivation(items, videoOf);
  const drawn = status !== 'loading' && !(status === 'ready' && items.length === 0);
  const focused = useKeyboardScroll(listRef, drawn, t('ui.list.label'));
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
    const next = indices.flatMap((index) => {
      const item = items[index];
      return item === undefined ? [] : [keyOf(item)];
    });
    if (next.length === keys.length && next.every((key, at) => key === keys[at])) return;
    visible.current = { indices, keys: next };
    onVisibleChange(next);
  }, [items, keyOf, onVisibleChange]);

  const wasAtTop = useRef<boolean | null>(null);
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
  const lastEndRequest = useRef(scrollToEndRequest);
  const awaitsItem = useRef(false);
  const itemCount = useRef(items.length);
  useEffect(() => {
    const grew = items.length > itemCount.current;
    itemCount.current = items.length;
    if (lastEndRequest.current !== scrollToEndRequest) {
      lastEndRequest.current = scrollToEndRequest;
      if (scrollToEndRequest !== undefined) {
        awaitsItem.current = !grew;
        listRef.current?.scrollToEnd({ animated: !reducedMotion });
      }
      return;
    }
    if (grew && awaitsItem.current) {
      awaitsItem.current = false;
      listRef.current?.scrollToEnd({ animated: !reducedMotion });
    }
  }, [scrollToEndRequest, items.length, reducedMotion]);

  if (status === 'loading') {
    return (
      <View style={CLIPPED} testID={testID} {...refreshAction}>
        {top}
        <Skeletons shape={loadingShape} count={LOADING_COUNT} columns={columns} />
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
        return <Skeletons shape={loadingShape} count={LOADING_MORE_COUNT} columns={columns} />;
      case 'moreFailed':
        return (
          <View style={[FAILED, { paddingHorizontal: layout.gutter }]}>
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

  const list = (
    <FlashList
      ref={listRef}
      data={items}
      renderItem={({ item, index }) => renderItem(item, index)}
      keyExtractor={keyOf}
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
      ListHeaderComponent={
        bottom ? (
          <>
            {top}
            {pagingEdge()}
            {header}
          </>
        ) : top === null || top === undefined ? (
          header
        ) : (
          <>
            {top}
            {header}
          </>
        )
      }
      ListFooterComponent={bottom ? null : pagingEdge()}
      ItemSeparatorComponent={separatorOf(separator)}
      {...(bottom
        ? {
            // The first frame shows the last item; an older page leaves the items in view where
            // they are; an item that arrives while the reader is at the bottom stays in view.
            maintainVisibleContentPosition: {
              startRenderingFromBottom: true,
              autoscrollToBottomThreshold: STAYS_AT_BOTTOM_WITHIN,
              animateAutoScrollToBottom: !reducedMotion,
            },
            onStartReached: (): void => {
              if (canLoadMore(status)) onEndReached?.();
            },
          }
        : {
            onEndReached: (): void => {
              if (canLoadMore(status)) onEndReached?.();
            },
          })}
      viewabilityConfig={ITEM_VISIBILITY}
      onViewableItemsChanged={
        onVisibleChange === undefined
          ? null
          : ({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
              const keys = viewableItems.map((token) => keyOf(token.item));
              visible.current = {
                indices: viewableItems.flatMap((token) =>
                  token.index === null ? [] : [token.index],
                ),
                keys,
              };
              onVisibleChange(keys);
            }
      }
      {...(activation.pairs === null ? {} : { viewabilityConfigCallbackPairs: activation.pairs })}
      scrollEventThrottle={16}
      onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, layoutMeasurement } = event.nativeEvent;
        const pending = restore.current;
        if (pending !== null && Math.abs(contentOffset.y - pending) < 1) restore.current = null;
        // A list that is not displayed measures nothing, and until it is back where it was left its
        // offset is not one to keep.
        if (!shown.current.hidden && layoutMeasurement.height > 0 && restore.current === null) {
          shown.current.offset = contentOffset.y;
          const atTop = isAtTop(contentOffset.y);
          if (atTop !== wasAtTop.current) {
            wasAtTop.current = atTop;
            onAtTopChange?.(atTop);
          }
          if (restoreKey !== undefined) {
            rememberOffset(restoreKey, contentOffset.y);
          }
        }
        activation.scrolled();
      }}
      onMomentumScrollEnd={activation.momentumEnded}
      {...(focused
        ? {
            overrideProps: {
              style: { ...focusRingStyle(theme, radius.none), outlineOffset: RING_INSET },
            },
          }
        : {})}
      onCommitLayoutEffect={() => {
        // Before the first paint of the items, so the list opens where it was left.
        const offset = restore.current;
        if (offset === null) return;
        restore.current = null;
        if (offset > 0) listRef.current?.scrollToOffset({ offset, animated: false });
      }}
    />
  );

  return (
    <View
      style={ROOT}
      testID={testID}
      onLayout={(event: LayoutChangeEvent) => {
        if (wasAtTop.current === null) {
          wasAtTop.current = true;
          onAtTopChange?.(true);
        }
        const hidden = event.nativeEvent.layout.height === 0;
        const back = shown.current.hidden && !hidden;
        shown.current.hidden = hidden;
        const { offset } = shown.current;
        if (!back || offset <= 0) return;
        // Now, and again once its items are measured, before they are painted.
        restore.current = offset;
        listRef.current?.scrollToOffset({ offset, animated: false });
      }}
      {...refreshAction}
    >
      <ActiveVideoContext.Provider value={activation.activeKey}>
        {pull === null || onRefresh === undefined ? (
          list
        ) : (
          <pull.ListPull onRefresh={onRefresh} refreshing={refreshing} testID={`${testID}-pull`}>
            {list}
          </pull.ListPull>
        )}
      </ActiveVideoContext.Provider>
    </View>
  );
}
