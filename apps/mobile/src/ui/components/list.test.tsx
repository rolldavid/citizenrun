import type * as FlashListModule from '@shopify/flash-list';
import { act, cleanup, fireEvent, screen, within, waitFor } from '@testing-library/react';
import { createElement, useEffect, useImperativeHandle, useLayoutEffect } from 'react';
import type { JSX, ReactElement, ReactNode, Ref } from 'react';
import { StyleSheet } from 'react-native';
import type * as ReactNative from 'react-native';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { video } from '@/platform/video';
import { hapticsFake } from '@/test/platform/haptics';
import { linksFake } from '@/test/platform/links';
import { videoFake } from '@/test/platform/video';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { ScreenFocusScope } from '@/ui/motion';
import { ShellLayout } from '@/ui/shells/app-shell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { STATES as SHELL_STATES } from '@/ui/shells/app-shell.fixtures';
import { emitReselect } from '@/ui/shells/reselect';
import { useActiveShortcuts } from '@/ui/shortcuts';
import type { ActiveShortcut } from '@/ui/shortcuts';
import { color, gutter, radius, rule, size, space, z } from '@/ui/tokens';

import {
  List,
  ListCell,
  ListKeyboardScope,
  canLoadMore,
  nextFocusIndex,
  recallOffset,
  rememberOffset,
  useIsActiveVideo,
  useListItemFocus,
  useListKeyboardScope,
} from './list';
import { loadGestureParts } from './gesture-parts-loader';
import type { ListProps } from './list';
import { GROUND, PREVIEW, STATES } from './list.fixtures';
import { ListCellLayer } from './list-cell-layer';
import { ListEdgeRoom, useListSideRoom } from './list-side-room';
import { ListUnderContext } from './list-under';
import { InteractionPreview, Pressable } from './pressable';
import { Screen } from './screen';
import { Text } from './text';
import { Tooltip } from './tooltip';

type FlashListProps<T> = FlashListModule.FlashListProps<T>;
type ScrollEvent = ReactNative.NativeSyntheticEvent<ReactNative.NativeScrollEvent>;
type ViewToken<T> = FlashListModule.ViewToken<T>;

/** What the list under test hands the list library, and the one method of it the list calls. */
const flash = vi.hoisted(() => ({
  /** True: a stand-in that draws every item takes the library's place. */
  standIn: false,
  /** The scroll element of the stand-in, which draws none of its own. */
  node: null as HTMLElement | null,
  props: [] as unknown[],
  scrollToOffset: vi.fn(),
  scrollToEnd: vi.fn(),
  recomputeViewableItems: vi.fn(),
  scrollToIndex: vi.fn(),
  /** Where the list stands. */
  offset: 0,
  /** Where each item lies under the first one, and how high it is. */
  layouts: [] as { y: number; height: number }[],
  /** How high the library takes each item for, by its number, and what stands over the first. */
  heights: [] as number[],
  /** The number of the item in the middle of what is in view. */
  middle: 0,
  over: 0,
  /** The library tells of its layout after a later drawing than the one that brought the items. */
  late: false,
  /** The library's own layout call, as it hands it to what is drawn inside its list. */
  layout: vi.fn(),
}));

// jsdom lays nothing out, so the library draws a header and a footer and no item there. The cases
// that read what the list hands the library, or need its items drawn, switch a stand-in on.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<typeof FlashListModule>();
  type Handle = FlashListModule.FlashListRef<unknown>;
  type Handed = FlashListProps<unknown> & { ref?: Ref<Handle> };
  function StandIn(props: Handed): ReactElement {
    const {
      ref,
      data,
      renderItem,
      keyExtractor,
      ItemSeparatorComponent: Separator,
      ListHeaderComponent: header,
      ListFooterComponent: footer,
      onCommitLayoutEffect,
    } = props;
    // The list calls these nine methods of the library's list.
    useImperativeHandle(
      ref,
      () =>
        ({
          scrollToOffset: flash.scrollToOffset,
          scrollToEnd: flash.scrollToEnd,
          scrollToIndex: flash.scrollToIndex,
          recomputeViewableItems: flash.recomputeViewableItems,
          getAbsoluteLastScrollOffset: () => flash.offset,
          getScrollableNode: () => flash.node,
          getFirstItemOffset: () => flash.over,
          getLayout: (index: number) =>
            flash.layouts[index] ??
            (index < flash.heights.length
              ? { y: flash.heights.slice(0, index).reduce((sum, height) => sum + height, 0) }
              : undefined),
          computeVisibleIndices: () => ({
            startIndex: flash.middle - 1,
            endIndex: flash.middle + 1,
          }),
        }) as unknown as Handle, // nine methods stand in
      [],
    );
    // The library tells the list when its items are laid out, before they are painted.
    useLayoutEffect(() => {
      flash.props.push(props);
      if (!flash.late) onCommitLayoutEffect?.();
    });
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      header as ReactElement | null, // the list under test hands an element
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
          Separator !== null && Separator !== undefined && index < items.length - 1
            ? createElement(Separator)
            : null,
        ),
      ),
      footer as ReactElement | null, // the list under test hands an element
    );
  }
  return {
    ...actual,
    FlashList: (props: Handed): ReactElement =>
      flash.standIn ? createElement(StandIn, props) : createElement(actual.FlashList, props),
    // Read once per render, as the library's own is: the stand-in provides no context of its own.
    useFlashListContext: (): ReturnType<typeof actual.useFlashListContext> => {
      const own = actual.useFlashListContext();
      return flash.standIn
        ? ({ layout: flash.layout } as unknown as typeof own) // the one member the list calls
        : own;
    },
  };
});

// The props each View receives, so the cases below can read what a phone's screen reader is told:
// the web drops those props before they reach the page.
const views = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;
type Row = (typeof STATES)['ready']['items'][number];

const STATE_NAMES = [
  'loading',
  'loadingRows',
  'ready',
  'loadingMore',
  'moreFailed',
  'end',
  'empty',
  'dotted',
  'withRefresh',
  'spanned',
  'anchoredBottom',
  'anchoredBottomMoreFailed',
] as const;

const NARROW = [360, 740] as const;
const COMPACT = [390, 844] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const END = 'That is every office in Wren County.';
// A page that failed has no error code: the notice blames no side.
const FAILED = 'Something went wrong. Try again.';

/** An item of the video cases: `d` and `b` have a video. */
type Clip = { id: string; video: string | null };

const A: Clip = { id: 'a', video: null };
const B: Clip = { id: 'b', video: 'https://media.example/b.mp4' };
const C: Clip = { id: 'c', video: null };
const D: Clip = { id: 'd', video: 'https://media.example/d.mp4' };
const CLIPS = [A, B, C, D] as const;

function videoOf(item: Clip): { key: string; url: string } | null {
  return item.video === null ? null : { key: `video-${item.id}`, url: item.video };
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one element, in place of whatever was drawn before. */
function draw(element: ReactElement, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  flash.props = [];
  views.props = [];
  flash.scrollToOffset.mockClear();
  flash.scrollToEnd.mockClear();
  flash.scrollToIndex.mockClear();
  flash.layout.mockClear();
  flash.heights = [];
  flash.over = 0;
  flash.late = false;
  flash.middle = 0;
  return renderWithProviders(element, options).container;
}

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  draw(<List<Row> {...STATES[state]} />, options);
  return screen.getByTestId(STATES[state].testID);
}

/** What the list handed the library at its latest render. */
function handed<T>(): FlashListProps<T> {
  const latest = flash.props.at(-1);
  if (latest === undefined) {
    throw new Error('the list drew no library list');
  }
  return latest as FlashListProps<T>; // recorded by the stand-in from the list under test
}

type RefreshAction = { name: string; label?: string };
type ActionEvent = { nativeEvent: { actionName: string } };

/** What the list's container tells a phone's screen reader it can do. */
function containerActions(testID: string): {
  actions: readonly RefreshAction[] | undefined;
  dispatch: ((event: ActionEvent) => void) | undefined;
} {
  const container = views.props.findLast((props) => props['testID'] === testID);
  if (container === undefined) {
    throw new Error('the list drew no container');
  }
  return {
    actions: container['accessibilityActions'] as readonly RefreshAction[] | undefined,
    dispatch: container['onAccessibilityAction'] as ((event: ActionEvent) => void) | undefined,
  };
}

/** The columns the list gives one item, as the library asks for them. */
function spanOfItem(item: Row, index: number, columns: number): number | undefined {
  const layout: { span?: number } = {};
  handed<Row>().overrideItemLayout?.(layout, item, index, columns);
  return layout.span;
}

/** A view token of the library for one item. */
function token<T>(item: T, index: number): ViewToken<T> {
  return { item, index, key: String(index), isViewable: true, timestamp: 0 };
}

function see<T>(items: readonly T[], all: readonly T[]): void {
  act(() => {
    handed<T>().onViewableItemsChanged?.({
      viewableItems: items.map((item) => token(item, all.indexOf(item))),
      changed: [],
    });
  });
}

/**
 * The items in view as a video pair hears them: the pair that asks how much of an item shows, or
 * with `filling` the pair that asks how much of the list an item fills.
 */
function seeVideos<T>(items: readonly T[], all: readonly T[], filling = false): void {
  const pair = handed<T>().viewabilityConfigCallbackPairs?.[filling ? 1 : 0];
  if (pair === undefined) {
    throw new Error('the list handed the library no video pair');
  }
  act(() => {
    pair.onViewableItemsChanged?.({
      viewableItems: items.map((item) => token(item, all.indexOf(item))),
      changed: [],
    });
  });
}

function momentumEnd(): void {
  act(() => {
    handed().onMomentumScrollEnd?.({} as ScrollEvent); // the list reads nothing of it
  });
}

/** A scroll of the list to the offset given; a list that is not displayed measures 0 high. */
function scrollTo(offset: number, height: number = COMPACT[1]): void {
  const event = {
    nativeEvent: { contentOffset: { x: 0, y: offset }, layoutMeasurement: { width: 0, height } },
  };
  act(() => {
    // The list reads the offset and the height it is shown at.
    handed().onScroll?.(event as ScrollEvent);
  });
}

/** A scroll of a thread: where it stands, how high it is drawn and how high its messages are. */
function scrollThread(offset: number, height: number, content: number): void {
  const event = {
    nativeEvent: {
      contentOffset: { x: 0, y: offset },
      layoutMeasurement: { width: COMPACT[0], height },
      contentSize: { width: COMPACT[0], height: content },
    },
  };
  act(() => {
    // The list reads the offset and the two heights.
    handed().onScroll?.(event as ScrollEvent);
  });
}

/** The messages of a thread are as high as given from now on. */
function contentGrows(content: number): void {
  act(() => {
    handed().onContentSizeChange?.(COMPACT[0], content);
  });
}

/** Lays the list's own box out at the height given: 0 while it is not displayed. */
function layOut(testID: string, height: number): void {
  const onLayout = views.props.findLast(
    (each) => each['testID'] === testID && typeof each['onLayout'] === 'function',
  )?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`the list ${testID} is not laid out`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: COMPACT[0], height } } });
  });
}

/** A cell that writes out whether its video is the active one. */
function Playing({ id }: { id: string }): JSX.Element {
  return (
    <Text role="body" testID={`probe.playing-${id}`}>
      {String(useIsActiveVideo(`video-${id}`))}
    </Text>
  );
}

function playing(id: string): string | null {
  return screen.getByTestId(`probe.playing-${id}`).textContent;
}

/** A list of the four clips, each cell saying whether it plays. */
function clipList(more: Partial<ListProps<Clip>> = {}): JSX.Element {
  return (
    <List<Clip>
      items={CLIPS}
      renderItem={(item) => <Playing id={item.id} />}
      keyOf={(item) => item.id}
      status="ready"
      testID="probe.list"
      {...more}
    />
  );
}

// On a phone the pull's parts load as the app starts, before a list is drawn.
beforeAll(async () => {
  await loadGestureParts();
});

afterEach(() => {
  flash.standIn = false;
  flash.node = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('List', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [NARROW, COMPACT]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          cleanup();
          renderWithProviders(
            <InteractionPreview state={PREVIEW[state] ?? {}}>
              <List<Row> {...STATES[state]} />
            </InteractionPreview>,
            { theme },
          );
          // The list fills its parent, which gives it a height.
          const root = screen.getByTestId(STATES[state].testID);
          expect(root.style.flexGrow, state).toBe('1');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the twelve states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.loading.loadingShape).toBe('card');
    expect('loadingShape' in STATES.loadingRows).toBe(false);
    expect(STATES.ready.items).toHaveLength(12);
    expect(STATES.ready.separator).toBe('soft');
    expect(STATES.dotted.separator).toBe('dotted');
    expect(STATES.empty.items).toHaveLength(0);
    expect(STATES.empty.status).toBe('ready');
    // A list that scrolls and can be refreshed, and a two-column list with one item across both.
    expect(STATES.withRefresh.items).toHaveLength(20);
    expect(new Set(STATES.withRefresh.items.map(STATES.withRefresh.keyOf)).size).toBe(20);
    expect(STATES.withRefresh.refreshing).toBe(false);
    expect(typeof STATES.withRefresh.onRefresh).toBe('function');
    expect(STATES.spanned.items).toHaveLength(6);
    expect(STATES.spanned.columns).toBe(2);
    // A thread: thirty numbered rows, anchored to the bottom, ready and with a failed older page.
    for (const state of ['anchoredBottom', 'anchoredBottomMoreFailed'] as const) {
      expect(STATES[state].anchor, state).toBe('bottom');
      expect(STATES[state].items, state).toHaveLength(30);
      expect(STATES[state].items.at(-1)?.name, state).toBe('Row 30');
      expect(new Set(STATES[state].items.map(STATES[state].keyOf)).size, state).toBe(30);
    }
    expect(STATES.anchoredBottom.status).toBe('ready');
    expect(STATES.anchoredBottomMoreFailed.status).toBe('moreFailed');
    for (const state of STATE_NAMES) {
      if (state !== 'anchoredBottom' && state !== 'anchoredBottomMoreFailed') {
        expect('anchor' in STATES[state], state).toBe(false);
      }
    }
    for (const state of STATE_NAMES) {
      expect(STATES[state].testID, state).toMatch(TEST_ID);
    }
    // Each row has a key of its own.
    expect(new Set(STATES.ready.items.map(STATES.ready.keyOf)).size).toBe(12);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('loading draws three skeletons and nothing else', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const cards = drawState('loading');
    expect(within(cards).getAllByRole('progressbar')).toHaveLength(3);
    // The shape asked for: a card has a canvas.
    for (const skeleton of within(cards).getAllByRole('progressbar')) {
      expect(skeleton.innerHTML).toContain('aspect-ratio');
    }
    // Not the library's list, no footer, no words, no spinner.
    expect(flash.props).toHaveLength(0);
    expect(cards.textContent).toBe('');
    expect(cards.querySelectorAll('svg, img, [data-testid]')).toHaveLength(0);
    // The skeleton cards stand the feed gap inside each edge and apart, and are cut at the list's own edge.
    expect(cards.style.overflow).toBe('hidden');
    const holder = cards.firstElementChild;
    expect(cards.children).toHaveLength(1);
    expect(holder instanceof HTMLElement ? holder.style.paddingLeft : null).toBe(
      `${String(space.feedGap)}px`,
    );
    expect(holder instanceof HTMLElement ? holder.style.gap : null).toBe(
      `${String(space.feedGap)}px`,
    );

    // A row by default.
    const rows = drawState('loadingRows');
    expect(within(rows).getAllByRole('progressbar')).toHaveLength(3);
    for (const skeleton of within(rows).getAllByRole('progressbar')) {
      expect(skeleton.innerHTML).not.toContain('aspect-ratio');
      expect(skeleton.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe(
        `${String(size.listRowMin)}px`,
      );
    }

    // Nothing else, whatever else the list was given.
    const full = draw(
      <List<Row>
        {...STATES.ready}
        status="loading"
        header={<Text role="body">Offices</Text>}
        end={<Text role="body">{END}</Text>}
      />,
    );
    expect(within(full).getAllByRole('progressbar')).toHaveLength(3);
    expect(full.textContent).toBe('');
    expect(flash.props).toHaveLength(0);
  });

  it('draws the top its screen hands it above everything of its own, in every state', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const offline = 'No connection.';
    // A screen that does not scroll under the bar of Home: the bar and the offline line are the
    // list's to draw, so they scroll away with its items.
    const under = (props: ListProps<Row>): HTMLElement => {
      draw(
        <Screen
          appBar={{ variant: 'home', unreadMessages: 0, onOpenMessages: null }}
          scroll={false}
          offline={true}
          testID="probe.screen"
        >
          <List<Row> {...props} />
        </Screen>,
      );
      return screen.getByTestId(props.testID);
    };
    const before = (earlier: Element, later: Element): boolean =>
      (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    /** The bar's mark and the offline line, both inside the list, in that order. */
    const topOf = (list: HTMLElement): Element => {
      const mark = within(list).getByRole('img');
      const line = within(list).getByText(offline);
      expect(before(mark, line)).toBe(true);
      // Drawn once: the screen keeps none of it above the list.
      expect(screen.getAllByRole('img')).toEqual([mark]);
      expect(screen.getAllByText(offline)).toEqual([line]);
      return line;
    };

    const loading = under(STATES.loading);
    const skeletons = within(loading).getAllByRole('progressbar');
    expect(skeletons).toHaveLength(3);
    expect(skeletons[0] !== undefined && before(topOf(loading), skeletons[0])).toBe(true);

    // Above the list's own header, in what the library scrolls.
    const ready = under({ ...STATES.ready, header: <Text role="body">Offices</Text> });
    const header = within(ready).getByText('Offices');
    const standIn = ready.querySelector('[data-stand-in="list"]');
    expect(standIn?.contains(topOf(ready))).toBe(true);
    expect(before(topOf(ready), header)).toBe(true);
    expect(before(header, within(ready).getByText('County Clerk'))).toBe(true);

    const empty = under(STATES.empty);
    expect(before(topOf(empty), within(empty).getByRole('heading', { level: 2 }))).toBe(true);

    // On its own, and on a screen whose bar stays, the list draws nothing but its own.
    const alone = drawState('ready');
    expect(within(alone).queryByRole('img')).toBeNull();
    draw(
      <Screen
        appBar={{ variant: 'screen', title: 'Wren County', onBack: null }}
        scroll={false}
        offline={true}
        testID="probe.screen"
      >
        <List<Row> {...STATES.ready} />
      </Screen>,
    );
    const kept = screen.getByTestId(STATES.ready.testID);
    expect(within(kept).queryByText(offline)).toBeNull();
    expect(before(screen.getByText(offline), kept)).toBe(true);
  });

  it('loading sets grid cells side by side in the columns of the list', () => {
    setViewport(...COMPACT);
    const root = draw(
      <List<Row> {...STATES.loading} loadingShape="cell" columns={3} testID="probe.list" />,
    );
    const skeletons = within(root).getAllByRole('progressbar');
    expect(skeletons).toHaveLength(3);
    const grid = skeletons[0]?.parentElement?.parentElement;
    expect(grid?.style.flexDirection).toBe('row');
    expect(grid?.style.flexWrap).toBe('wrap');
    // Edge to edge: a grid has no gutter.
    expect(grid?.style.paddingLeft).toBe('');
    for (const skeleton of skeletons) {
      expect(skeleton.parentElement?.style.width).toBe('33.333%');
      expect(skeleton.parentElement?.style.padding).toBe(`${String(space.pip)}px`);
    }
  });

  it('loadingMore draws two skeletons after the items', () => {
    setViewport(...COMPACT);
    // In the library's own list the footer is drawn where jsdom draws no item.
    const real = drawState('loadingMore');
    expect(within(real).getAllByRole('progressbar')).toHaveLength(2);

    flash.standIn = true;
    const root = drawState('loadingMore');
    const skeletons = within(root).getAllByRole('progressbar');
    expect(skeletons).toHaveLength(2);
    const cells = root.querySelectorAll('[data-cell]');
    expect(cells).toHaveLength(12);
    const last = cells[cells.length - 1];
    for (const skeleton of skeletons) {
      expect(
        (last?.compareDocumentPosition(skeleton) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      // Rows, as the list's loading shape says.
      expect(skeleton.innerHTML).not.toContain('aspect-ratio');
    }
    // Never a spinner footer.
    expect(root.querySelectorAll('img, [role="img"]')).toHaveLength(0);
  });

  it('moreFailed draws an error notice whose retry calls onRetryMore', () => {
    setViewport(...COMPACT);
    const onRetryMore = vi.fn();
    const state = STATES.moreFailed;
    for (const standIn of [false, true]) {
      flash.standIn = standIn;
      onRetryMore.mockClear();
      const root = draw(<List<Row> {...state} onRetryMore={onRetryMore} />);
      const notice = within(root).getByRole('alert');
      expect(within(notice).getByText(FAILED).style.color).toBe(written(color.light.danger));
      const retry = within(notice).getByTestId(`${state.testID}-retry-more`);
      expect(retry.getAttribute('aria-label')).toBe('Try again');
      fireEvent.click(retry);
      expect(onRetryMore, String(standIn)).toHaveBeenCalledTimes(1);
      // At the gutter, with room above and below.
      expect(notice.parentElement?.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
      expect(notice.parentElement?.style.paddingTop).toBe(`${String(space.x3)}px`);
    }
    // After the last item.
    const cells = screen.getByTestId(state.testID).querySelectorAll('[data-cell]');
    expect(
      (cells[cells.length - 1]?.compareDocumentPosition(screen.getByRole('alert')) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // With nothing to call, the notice has no button.
    const { onRetryMore: dropped, ...plain } = state;
    expect(typeof dropped).toBe('function');
    const root = draw(<List<Row> {...plain} />);
    expect(within(root).getByRole('alert').querySelectorAll('[data-testid]')).toHaveLength(0);
  });

  it('a list inside the gutter gives its skeletons and its failed line the room of its rows', () => {
    const sides = (box: HTMLElement | null | undefined): readonly (string | undefined)[] => [
      box?.style.paddingLeft,
      box?.style.paddingRight,
    ];
    /** What the list draws of its own in this state: the box round its rows, or round the line. */
    const drawn = (state: ListProps<Row>, given: { inset?: number }): HTMLElement => {
      const root = draw(<List<Row> {...state} {...given} />);
      if (state.status === 'moreFailed') {
        return within(root).getByRole('alert').parentElement as HTMLElement;
      }
      const [first] = within(root).getAllByRole('progressbar');
      return first?.parentElement?.parentElement as HTMLElement;
    };
    const states: readonly ListProps<Row>[] = [
      STATES.loadingRows,
      { ...STATES.loadingMore, loadingShape: 'row' },
      STATES.moreFailed,
    ];
    for (const [width, height, page] of [
      [...COMPACT, gutter.regular],
      [820, 1180, null],
    ] as const) {
      setViewport(width, height);
      for (const state of states) {
        const where = `${String(width)} ${state.status}`;
        // By itself a list keeps the page's gutter.
        const alone = sides(drawn(state, {}));
        expect(alone[0], where).toBe(alone[1]);
        if (page !== null) expect(alone[0], where).toBe(`${String(page)}px`);
        // Inside it, only what its rows keep: nothing, or the room of a focus ring.
        expect(sides(drawn(state, { inset: 0 })), where).toEqual(['0px', '0px']);
        expect(sides(drawn(state, { inset: space.x2 })), where).toEqual([
          `${String(space.x2)}px`,
          `${String(space.x2)}px`,
        ]);
      }
    }
  });

  it('end draws the end element', () => {
    setViewport(...COMPACT);
    expect(within(drawState('end')).getByText(END)).toBeDefined();

    flash.standIn = true;
    const root = drawState('end');
    const cells = root.querySelectorAll('[data-cell]');
    expect(
      (cells[cells.length - 1]?.compareDocumentPosition(within(root).getByText(END)) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Only at the end: the same list still loading shows none.
    expect(within(draw(<List<Row> {...STATES.end} status="ready" />)).queryByText(END)).toBeNull();
    expect(
      within(draw(<List<Row> {...STATES.end} status="loadingMore" />)).queryByText(END),
    ).toBeNull();
    // An end with nothing to say draws nothing.
    const { end: dropped, ...silent } = STATES.end;
    expect(dropped).toBeDefined();
    draw(<List<Row> {...silent} />);
    expect(handed().ListFooterComponent).toBeNull();
  });

  it('ready with no items draws empty', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const root = drawState('empty');
    expect(
      within(root).getByRole('heading', { level: 2, name: 'No offices here yet.' }),
    ).toBeDefined();
    // In place of the library's list.
    expect(flash.props).toHaveLength(0);
    expect(within(root).queryByRole('progressbar')).toBeNull();
    // With nothing to draw in its place, the list is its own empty box.
    const { empty: dropped, ...bare } = STATES.empty;
    expect(dropped).toBeDefined();
    expect(draw(<List<Row> {...bare} />).textContent).toBe('');
    expect(screen.getByTestId(STATES.empty.testID).children).toHaveLength(0);
    // A list that is still loading more, or has ended, with no items is not empty.
    draw(<List<Row> {...STATES.empty} status="end" />);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(flash.props.length).toBeGreaterThan(0);
  });

  it('hands the library the items with their keys, types and columns, and no size estimate', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const root = drawState('ready');
    const first = handed<Row>();
    expect(first.data).toBe(STATES.ready.items);
    expect(first.keyExtractor?.(STATES.ready.items[2] ?? { id: '', name: '' }, 2)).toBe('office-3');
    expect(first.numColumns).toBe(1);
    // D-178: the library measures; the list never guesses a size.
    expect(Object.keys(first).filter((name) => /estimated|drawDistance/i.test(name))).toEqual([]);
    expect('getItemType' in first).toBe(false);
    // Every row is drawn through the caller's function, in order.
    expect([...root.querySelectorAll('[data-cell]')].map((cell) => cell.textContent)).toEqual(
      STATES.ready.items.map((item) => item.name),
    );

    const renderItem = vi.fn((item: Row) => <Text role="body">{item.name}</Text>);
    draw(
      <List<Row>
        {...STATES.ready}
        renderItem={renderItem}
        columns={3}
        typeOf={(item) => (item.id === 'office-1' ? 'first' : 'rest')}
        header={<Text role="body">Offices</Text>}
      />,
    );
    const second = handed<Row>();
    expect(second.numColumns).toBe(3);
    expect(second.getItemType?.(STATES.ready.items[0] ?? { id: '', name: '' }, 0)).toBe('first');
    expect(second.getItemType?.(STATES.ready.items[1] ?? { id: '', name: '' }, 1)).toBe('rest');
    expect(renderItem).toHaveBeenCalledWith(STATES.ready.items[4], 4);
    // The header stands above the first item.
    const cells = screen.getByTestId(STATES.ready.testID).querySelectorAll('[data-cell]');
    expect(
      screen.getByText('Offices').compareDocumentPosition(cells[0] ?? document.body) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('a feed of cards keeps the room their shadows take beside the feed column', () => {
    flash.standIn = true;
    const marginOf = (loadingShape: 'card' | 'row', width: number): string => {
      const props = { ...STATES.ready, loadingShape };
      draw(<List<Row> {...props} />);
      const onLayout = views.props.findLast(
        (each) => each['testID'] === props.testID && typeof each['onLayout'] === 'function',
      )?.['onLayout'];
      if (typeof onLayout !== 'function') throw new Error('the list has no onLayout');
      act(() => {
        onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } } });
      });
      return screen.getByTestId(props.testID).style.marginLeft;
    };
    setViewport(1440, 900);
    expect(marginOf('card', 630)).toBe(`-${String(space.x8)}px`);
    expect(marginOf('row', 630)).toBe('');
    // On a phone the cards stand inside the list, which reaches the window's edges.
    setViewport(390, 844);
    expect(marginOf('card', 390)).toBe('');
  });

  it('keeps the room an item asks for beside the feed column, and no more than the shell leaves', () => {
    /** An item that draws a control past each side of its own box, as a carousel's pager does. */
    function Asks({ name }: { name: string }): JSX.Element {
      useListSideRoom(size.columnGap);
      return <Text role="body">{name}</Text>;
    }
    const asking: ListProps<Row> = {
      ...STATES.ready,
      renderItem: (item) => <Asks name={item.name} />,
    };
    /** The list is laid out `width` wide; a list that has taken room reports that much more. */
    const layOutWide = (width: number): void => {
      const onLayout = views.props.findLast(
        (each) => each['testID'] === asking.testID && typeof each['onLayout'] === 'function',
      )?.['onLayout'];
      if (typeof onLayout !== 'function') throw new Error('the list has no onLayout');
      act(() => {
        onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } } });
      });
    };
    const room = (): { margin: string; inset: unknown } => ({
      margin: screen.getByTestId(asking.testID).style.marginLeft,
      inset: handed<Row>().contentContainerStyle,
    });
    flash.standIn = true;

    // [window, the feed column there, the room the shell leaves beside it]
    for (const [width, height, column, free] of [
      // A rail of 72 and a column of 630: 59 beside it.
      [820, 1180, 630, size.columnGap],
      // 21 beside it: a part of what was asked.
      [744, 1133, 630, 21],
      // The column fills the room beside the rail: none.
      [640, 900, 568, 0],
      // Beside the right column the two stand as one block: the rest is at each side of it.
      [1440, 900, 630, size.columnGap],
      [1236, 800, 600, gutter.regular],
      // Alone at expanded it has more than that beside it, and takes no more than was asked.
      [1024, 768, 630, size.columnGap],
    ] as const) {
      const at = String(width);
      setViewport(width, height);
      draw(<List<Row> {...asking} />);
      // Until it is measured it is not known to be the feed column.
      expect(room(), at).toEqual({ margin: '', inset: undefined });
      layOutWide(column);
      if (free === 0) {
        expect(room(), at).toEqual({ margin: '', inset: undefined });
      } else {
        // The scroller reaches that far past the items on each side, and the content is inset by
        // the same, so the items stand where they stood and what they draw outside is not cut.
        expect(room(), at).toEqual({
          margin: `-${String(free)}px`,
          inset: { paddingHorizontal: free },
        });
        expect(screen.getByTestId(asking.testID).style.marginRight, at).toBe(`-${String(free)}px`);
        // Laid out again with the room it took, it is still the feed column.
        layOutWide(column + 2 * free);
        expect(room().margin, at).toBe(`-${String(free)}px`);
      }

      // A list that is not the feed column (a pane, a page as wide as the room) takes none: its
      // scroller would lie over what stands beside it.
      draw(<List<Row> {...asking} />);
      layOutWide(column - 100);
      expect(room(), at).toEqual({ margin: '', inset: undefined });

      // A list whose items ask for nothing is as wide as its column.
      draw(<List<Row> {...STATES.ready} />);
      layOutWide(column);
      expect(room(), at).toEqual({ margin: '', inset: undefined });

      // A grid's cells reach its edges: it keeps no room.
      draw(<List<Row> {...asking} columns={3} />);
      layOutWide(column);
      expect(room(), at).toEqual({ margin: '', inset: undefined });
    }

    // On a phone nothing stands beside a full-bleed item.
    setViewport(...COMPACT);
    draw(<List<Row> {...asking} />);
    layOutWide(COMPACT[0]);
    expect(room()).toEqual({ margin: '', inset: undefined });
  });

  it('raises what stands above the items over them while a tooltip in it shows', () => {
    flash.standIn = true;
    for (const anchor of ['top', 'bottom'] as const) {
      const header = (
        <Tooltip text="Clear">
          <Pressable role="button" label="Clear" testID="probe.clear">
            {null}
          </Pressable>
        </Tooltip>
      );
      draw(<List {...STATES.ready} anchor={anchor} header={header} />);
      const layer = (): number | undefined =>
        (
          StyleSheet.flatten(handed<Row>().ListHeaderComponentStyle) as
            ReactNative.ViewStyle | undefined
        )?.zIndex;
      expect(layer(), anchor).toBeUndefined();
      const control = screen.getByTestId('probe.clear');
      act(() => {
        control.focus();
      });
      expect(layer(), anchor).toBe(z.popover);
      act(() => {
        control.blur();
      });
      expect(layer(), anchor).toBeUndefined();
    }
  });

  it('a tooltip in it hangs to the side the list has room on, wherever in the window the list stands', async () => {
    flash.standIn = true;
    setViewport(1440, 900);
    const sideAt = async (left: number, listLeft: number): Promise<string> => {
      const header = (
        <Tooltip text="Clear">
          <Pressable role="button" label="Clear" testID="probe.clear">
            {null}
          </Pressable>
        </Tooltip>
      );
      draw(<List {...STATES.ready} header={header} />);
      const control = screen.getByTestId('probe.clear');
      const place = (element: HTMLElement | null, x: number, width: number): void => {
        if (element === null) throw new Error('there is nothing to place');
        element.getBoundingClientRect = () => new DOMRect(x, 0, width, 44);
      };
      place(control.parentElement, left, 44);
      place(screen.getByTestId(STATES.ready.testID), listLeft, 460);
      act(() => {
        control.focus();
      });
      const bubble = screen.getByText('Clear').parentElement;
      await waitFor(() => {
        expect(bubble?.style.opacity).toBe('');
      });
      return bubble?.parentElement?.style.right === '0px' ? 'end' : 'start';
    };
    // Left of the window's middle, at the right edge of a list in its left half.
    expect(await sideAt(650, 240)).toBe('end');
    expect(await sideAt(250, 240)).toBe('start');
    // Right of the window's middle, at the left edge of a list in its right half.
    expect(await sideAt(800, 790)).toBe('start');
  });

  it('draws each cell in a view that what it holds can raise above the next cell', () => {
    flash.standIn = true;
    for (const state of ['ready', 'spanned', 'anchoredBottom'] as const) {
      drawState(state);
      expect(handed<Row>().CellRendererComponent, state).toBe(ListCellLayer);
    }
  });

  it('a card skeleton is as wide as the canvas from medium up, and fills a phone', () => {
    /** As wide as a card's canvas in the window in use. */
    function Canvas(): JSX.Element {
      return <Text role="body">{`canvas ${String(useBreakpoint().canvasWidth)}`}</Text>;
    }
    const canvasWidth = (): number =>
      parseFloat(screen.getByText(/^canvas /u).textContent.replace('canvas ', ''));
    const widths = (): string[] =>
      within(screen.getByTestId(STATES.loading.testID))
        .getAllByRole('progressbar')
        .map((skeleton) => skeleton.parentElement?.style.width ?? '');
    // [window, the feed column there: a card is as wide, however short the window]
    for (const [viewport, column] of [
      [[820, 1180], 630],
      [[1440, 900], 630],
      [[1440, 720], 630],
      [[1236, 800], 600],
      [[1024, 768], 630],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      draw(
        <>
          <Canvas />
          <List<Row> {...STATES.loading} />
        </>,
      );
      expect(canvasWidth(), String(viewport[0])).toBe(column);
      // As wide as the card that takes its place, and never wider than the column.
      expect(widths(), String(viewport[0])).toHaveLength(3);
      for (const width of widths()) {
        expect(width.endsWith('px'), String(viewport[0])).toBe(true);
        expect(parseFloat(width), String(viewport[0])).toBeCloseTo(canvasWidth());
      }
      const holder = screen
        .getByTestId(STATES.loading.testID)
        .querySelector('[role="progressbar"]')?.parentElement;
      expect(holder?.style.maxWidth).toBe('100%');
    }
    // On a phone the card fills the room between the feed gaps.
    setViewport(...COMPACT);
    drawState('loading');
    expect(widths()).toEqual(Array(3).fill('100%'));
    // A row skeleton fills its column at every width.
    setViewport(1440, 900);
    draw(<List<Row> {...STATES.loadingRows} />);
    for (const skeleton of within(screen.getByTestId(STATES.loadingRows.testID)).getAllByRole(
      'progressbar',
    )) {
      expect(skeleton.parentElement?.style.width).toBe('100%');
    }
  });

  it('keeps the room its holder asks for at each edge, and hands none on to a list inside it', () => {
    const room = rule.focus + rule.focusGap;
    flash.standIn = true;
    for (const viewport of [COMPACT, [820, 1180], [1440, 900]] as const) {
      setViewport(viewport[0], viewport[1]);
      draw(
        <ListEdgeRoom room={room}>
          <List<Row>
            {...STATES.ready}
            renderItem={(item, index) =>
              index === 0 ? (
                <List<Row> {...STATES.empty} testID="probe.inner-list" />
              ) : (
                <Text role="body">{item.name}</Text>
              )
            }
          />
        </ListEdgeRoom>,
      );
      // The scroller reaches a ring's room past its items on each side, and the content is inset
      // by the same: the items stand where they stood, and a ring at the edge is not cut.
      const outer = screen.getByTestId(STATES.ready.testID);
      expect(outer.style.marginLeft).toBe(`-${String(room)}px`);
      expect(outer.style.marginRight).toBe(`-${String(room)}px`);
      expect(
        flash.props
          .map((each) => (each as FlashListProps<Row>).contentContainerStyle)
          .filter((each) => each !== undefined),
      ).toContainEqual({ paddingHorizontal: room });
      expect(screen.getByTestId('probe.inner-list').style.marginLeft).toBe('');
      // With nothing asked a list is as wide as its box.
      drawState('ready');
      expect(screen.getByTestId(STATES.ready.testID).style.marginLeft).toBe('');
    }
  });

  it('leaves the row gap or the feed gap between items, with no line, and nothing by default', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const separatorsOf = (root: HTMLElement): Element[] =>
      [...root.querySelectorAll('[data-cell]')].flatMap((cell) =>
        [...cell.children].filter((child) => child.getAttribute('aria-hidden') === 'true'),
      );

    // Between items, so one fewer than the items.
    const soft = separatorsOf(drawState('ready'));
    expect(soft).toHaveLength(11);
    for (const line of soft) {
      // Between two row cards: 8 points of ground, with no line drawn on it.
      const drawn = line instanceof HTMLElement ? line.style : null;
      expect(drawn?.height).toBe(`${String(space.x2)}px`);
      expect(drawn?.backgroundColor).toBe('');
      expect(drawn?.borderWidth).toBe('');
    }
    const dotted = separatorsOf(drawState('dotted'));
    expect(dotted).toHaveLength(11);
    for (const line of dotted) {
      // The feed's separator is a band of ground the height of the feed gap, with nothing drawn on it.
      expect(line instanceof HTMLElement ? line.style.height : null).toBe(
        `${String(space.feedGap)}px`,
      );
      expect(line.querySelectorAll('svg')).toHaveLength(0);
    }
    const { separator: dropped, ...plain } = STATES.ready;
    expect(dropped).toBe('soft');
    draw(<List<Row> {...plain} />);
    expect(handed().ItemSeparatorComponent).toBeNull();
    expect(separatorsOf(screen.getByTestId(STATES.ready.testID))).toHaveLength(0);
  });

  it('loads more only when ready', () => {
    expect(canLoadMore('ready')).toBe(true);
    for (const status of ['loading', 'loadingMore', 'moreFailed', 'end'] as const) {
      expect(canLoadMore(status), status).toBe(false);
    }
    // The end of the list reaches the caller in that one status.
    setViewport(...COMPACT);
    flash.standIn = true;
    const onEndReached = vi.fn();
    for (const status of ['loadingMore', 'moreFailed', 'end'] as const) {
      draw(<List<Row> {...STATES.ready} status={status} onEndReached={onEndReached} />);
      handed().onEndReached?.();
      expect(onEndReached, status).not.toHaveBeenCalled();
    }
    draw(<List<Row> {...STATES.ready} onEndReached={onEndReached} />);
    handed().onEndReached?.();
    expect(onEndReached).toHaveBeenCalledTimes(1);
    // A list with no next page takes the event and does nothing.
    drawState('ready');
    expect(() => handed().onEndReached?.()).not.toThrow();
  });

  it('anchor top is unchanged', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const onEndReached = vi.fn();
    // With no anchor, and with the default named, the list is handed nothing of a thread's.
    for (const anchor of [undefined, 'top'] as const) {
      const root = draw(
        <List<Row>
          {...STATES.moreFailed}
          {...(anchor === undefined ? {} : { anchor })}
          onEndReached={onEndReached}
        />,
      );
      const given = handed<Row>();
      expect(given.maintainVisibleContentPosition, String(anchor)).toEqual({ disabled: true });
      expect(given.onStartReached, String(anchor)).toBeUndefined();
      expect(typeof given.onEndReached, String(anchor)).toBe('function');
      // The paging edge is the end: the notice of a failed page follows the last item.
      const cells = root.querySelectorAll('[data-cell]');
      const notice = within(root).getByRole('alert');
      expect(
        (cells[cells.length - 1]?.compareDocumentPosition(notice) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        String(anchor),
      ).toBeTruthy();
    }
    // A request for the end is no business of the top: the list still goes to its top on its own.
    draw(<List<Row> {...STATES.ready} scrollToTopRequest={0} />);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
  });

  it('bottom anchor puts the paging edge on top', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const before = (earlier: Element | undefined, later: Element): boolean =>
      earlier !== undefined &&
      (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const firstCell = (root: HTMLElement): Element => {
      const cell = root.querySelector('[data-cell="0"]');
      if (cell === null) throw new Error('the list drew no item');
      return cell;
    };
    const onRetryMore = vi.fn();
    const onEndReached = vi.fn();
    const header = <Text role="caption">Above the first row.</Text>;

    // A failed older page: the notice and its retry stand before the first item, the header
    // between the notice and the item, and nothing after the last item.
    const state = STATES.anchoredBottomMoreFailed;
    const failed = draw(
      <List<Row>
        {...state}
        header={header}
        onRetryMore={onRetryMore}
        onEndReached={onEndReached}
      />,
    );
    const notice = within(failed).getByRole('alert');
    expect(within(notice).getByText(FAILED)).toBeDefined();
    expect(before(notice, firstCell(failed))).toBe(true);
    const above = within(failed).getByText('Above the first row.');
    expect(before(notice, above)).toBe(true);
    expect(before(above, firstCell(failed))).toBe(true);
    fireEvent.click(within(notice).getByTestId(`${state.testID}-retry-more`));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    const cells = failed.querySelectorAll('[data-cell]');
    expect(cells).toHaveLength(30);
    expect(before(cells[cells.length - 1], notice)).toBe(false);
    expect(handed<Row>().ListFooterComponent).toBeNull();

    // The library keeps the thread at its newest item and reports the top as the edge.
    const given = handed<Row>();
    expect(given.maintainVisibleContentPosition).toEqual({
      startRenderingFromBottom: true,
      autoscrollToBottomThreshold: 0.2,
      animateAutoScrollToBottom: true,
    });
    expect(given.onEndReached).toBeUndefined();
    // The top asks for the older page only while the list is ready.
    given.onStartReached?.();
    expect(onEndReached).not.toHaveBeenCalled();
    for (const status of ['loadingMore', 'end'] as const) {
      draw(<List<Row> {...STATES.anchoredBottom} status={status} onEndReached={onEndReached} />);
      handed<Row>().onStartReached?.();
      expect(onEndReached, status).not.toHaveBeenCalled();
    }
    draw(<List<Row> {...STATES.anchoredBottom} onEndReached={onEndReached} />);
    handed<Row>().onStartReached?.();
    expect(onEndReached).toHaveBeenCalledTimes(1);
    expect(
      within(screen.getByTestId(STATES.anchoredBottom.testID)).queryByRole('alert'),
    ).toBeNull();

    // An older page that is loading: its skeletons stand before the first item too.
    const loading = draw(<List<Row> {...STATES.anchoredBottom} status="loadingMore" />);
    const skeletons = within(loading).getAllByRole('progressbar');
    expect(skeletons).toHaveLength(2);
    for (const skeleton of skeletons) {
      expect(before(skeleton, firstCell(loading))).toBe(true);
    }
    // And so does what closes a thread that has no older page.
    const ended = draw(
      <List<Row> {...STATES.anchoredBottom} status="end" end={<Text role="caption">{END}</Text>} />,
    );
    expect(before(within(ended).getByText(END), firstCell(ended))).toBe(true);

    // Under reduced motion the list goes to a new last item at once.
    draw(<List<Row> {...STATES.anchoredBottom} />, { reducedMotion: true });
    expect(handed<Row>().maintainVisibleContentPosition?.animateAutoScrollToBottom).toBe(false);
  });

  it('asks for what came in above once a list goes on whose top was reached at its end', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    cleanup();
    const onEndReached = vi.fn();
    const listAt = (status: 'end' | 'ready', items = STATES.anchoredBottom.items) => (
      <List<Row> {...STATES.anchoredBottom} {...{ status, items, onEndReached }} />
    );
    const { rerender } = renderWithProviders(listAt('end'));
    // Nobody has been at the top: what goes on there waits for a reader.
    rerender(listAt('ready'));
    expect(onEndReached).not.toHaveBeenCalled();
    rerender(listAt('end'));
    act(() => {
      handed<Row>().onStartReached?.();
    });
    expect(onEndReached).not.toHaveBeenCalled();
    rerender(listAt('ready'));
    expect(onEndReached).toHaveBeenCalledTimes(1);
    // Once: the next page is asked for by a scroll again.
    rerender(listAt('end'));
    rerender(listAt('ready'));
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it('a list anchored to its bottom stays where it is when its tab is chosen again', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    cleanup();
    renderWithProviders(
      <ShellLayout {...SHELL_STATES.signedIn} active="explore" breakpoint="compact">
        <List<Row> {...STATES.anchoredBottom} />
      </ShellLayout>,
    );
    flash.scrollToOffset.mockClear();
    emitReselect('explore');
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
  });

  it('scrollToEndRequest', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const rows = STATES.anchoredBottom.items;
    const thread = (
      request: number | undefined,
      items: readonly Row[] = rows.slice(0, 20),
    ): JSX.Element => (
      <List<Row>
        {...STATES.anchoredBottom}
        items={items}
        {...(request === undefined ? {} : { scrollToEndRequest: request })}
      />
    );
    cleanup();
    flash.scrollToEnd.mockClear();
    const view = renderWithProviders(thread(0));
    // The first value is where the list starts, not a request.
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
    view.rerender(thread(0));
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
    // A new value scrolls to the last item once, with the platform's own motion.
    view.rerender(thread(1));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    expect(flash.scrollToEnd).toHaveBeenLastCalledWith({ animated: true });
    view.rerender(thread(1));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    // What was sent is drawn a moment after the request: the list goes to it when it arrives.
    view.rerender(thread(1, rows.slice(0, 21)));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
    // An item that arrives with no request before it moves nothing.
    view.rerender(thread(1, rows.slice(0, 22)));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
    // A request that comes with its item is answered once.
    view.rerender(thread(2, rows.slice(0, 23)));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(3);
    view.rerender(thread(2, rows.slice(0, 24)));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(3);

    // Two frames later it asks again, once: a busy phone can scroll before the item is drawn.
    cleanup();
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    try {
      flash.scrollToEnd.mockClear();
      const busy = renderWithProviders(thread(0));
      busy.rerender(thread(1, rows.slice(0, 21)));
      expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
      vi.advanceTimersToNextFrame();
      expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
      vi.advanceTimersToNextFrame();
      expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
      vi.runAllTimers();
      expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
      // A list that is closed first asks nothing more.
      busy.rerender(thread(2, rows.slice(0, 22)));
      expect(flash.scrollToEnd).toHaveBeenCalledTimes(3);
      cleanup();
      vi.runAllTimers();
      expect(flash.scrollToEnd).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }

    // Under reduced motion it jumps.
    cleanup();
    flash.scrollToEnd.mockClear();
    const still = renderWithProviders(thread(0), { reducedMotion: true });
    still.rerender(thread(1));
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    expect(flash.scrollToEnd).toHaveBeenLastCalledWith({ animated: false });

    // A list that was never asked scrolls nowhere.
    cleanup();
    flash.scrollToEnd.mockClear();
    const plain = renderWithProviders(thread(undefined));
    plain.rerender(thread(undefined, rows.slice(0, 21)));
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
  });

  it('a list anchored to its bottom stays at its end while the reader is there', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const { testID } = STATES.anchoredBottom;
    const open = (options: RenderWithProvidersOptions = {}): void => {
      cleanup();
      renderWithProviders(<List<Row> {...STATES.anchoredBottom} scrollToEndRequest={0} />, options);
      layOut(testID, 500);
      flash.scrollToEnd.mockClear();
    };
    const drawn = (): void => {
      act(() => {
        handed().onLoad?.({ elapsedTimeInMs: 1 });
      });
    };

    // Until its first items are drawn, the library alone puts it at its end.
    open();
    contentGrows(900);
    layOut(testID, 480);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
    drawn();

    // At the end, whatever is drawn under the last item is brought into view.
    scrollThread(400, 500, 900);
    contentGrows(992);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    expect(flash.scrollToEnd).toHaveBeenLastCalledWith({ animated: true });
    // Still on its way there, far above the new end, when the answer follows: it goes on to it.
    scrollThread(405, 500, 992);
    contentGrows(1260);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
    scrollThread(420, 500, 1260);
    contentGrows(1300);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(3);

    // The keyboard takes half of the list: the last item stays in view.
    scrollThread(800, 500, 1300);
    layOut(testID, 250);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(4);
    // Laid out again at the height it has, it has nothing to follow.
    layOut(testID, 250);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(4);

    // A little above the end, an older item that takes another height moves nothing.
    scrollThread(1050, 250, 1300);
    scrollThread(1005, 250, 1300);
    contentGrows(1340);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(4);
    // The keyboard takes them to the last item from there too.
    layOut(testID, 240);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(5);
    // Further up the reader is reading, and is left there.
    scrollThread(900, 240, 1340);
    contentGrows(1400);
    layOut(testID, 500);
    scrollThread(910, 500, 1600);
    contentGrows(1700);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(5);
    // Back at the end, it stays there again.
    scrollThread(1200, 500, 1700);
    contentGrows(1800);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(6);

    // A list that is not displayed measures nothing and goes nowhere.
    layOut(testID, 0);
    scrollThread(0, 0, 0);
    contentGrows(0);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(6);

    // Under reduced motion it jumps.
    open({ reducedMotion: true });
    drawn();
    contentGrows(992);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    expect(flash.scrollToEnd).toHaveBeenLastCalledWith({ animated: false });

    // A list that starts at its top follows nothing.
    draw(<List<Row> {...STATES.ready} />);
    flash.scrollToEnd.mockClear();
    drawn();
    contentGrows(992);
    layOut(STATES.ready.testID, 300);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
  });

  it('the scroll of a page that gave it more room is not a reader who went up', () => {
    setViewport(...COMPACT);
    const { testID } = STATES.anchoredBottom;
    const box = { height: 600 };
    const node = document.createElement('div');
    Object.defineProperty(node, 'clientHeight', { get: () => box.height });
    flash.standIn = true;
    flash.node = node;
    const watchers: { changed: () => void; seen: Element[] }[] = [];
    class Sizes {
      readonly #watcher: { changed: () => void; seen: Element[] };
      constructor(changed: () => void) {
        this.#watcher = { changed, seen: [] };
        watchers.push(this.#watcher);
      }
      observe(seen: Element): void {
        this.#watcher.seen.push(seen);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', Sizes);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    /** The box takes this height in a frame, which is then drawn. */
    const sized = (height: number): void => {
      box.height = height;
      act(() => {
        for (const { changed, seen } of watchers) if (seen.includes(node)) changed();
      });
    };
    const frames = (count: number): void => {
      for (let frame = 0; frame < count; frame += 1) vi.advanceTimersToNextFrame();
    };
    /** At its end at this height, and whether it follows its end from there, after `steps`. */
    const follows = (steps: () => void): boolean => {
      cleanup();
      renderWithProviders(<List<Row> {...STATES.anchoredBottom} />);
      act(() => {
        handed().onLoad?.({ elapsedTimeInMs: 1 });
      });
      layOut(testID, 600);
      sized(600);
      frames(3);
      scrollThread(2800, 600, 3400);
      steps();
      flash.scrollToEnd.mockClear();
      contentGrows(3500);
      return flash.scrollToEnd.mock.calls.length > 0;
    };
    try {
      // Taller for a frame: the page took it up by 336, and tells of it at the old height.
      const moment = (): void => {
        sized(936);
        frames(1);
        sized(600);
        flash.scrollToEnd.mockClear();
        scrollThread(2464, 600, 3400);
        // It goes back to its end at once: its height is the one it had.
        expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
      };
      expect(follows(moment)).toBe(true);
      // Taller for good, told with the scroll itself, as a phone does.
      expect(
        follows(() => {
          scrollThread(2200, 700, 3400);
        }),
      ).toBe(true);
      // One scroll is passed over: the next one up is the reader's.
      expect(
        follows(() => {
          moment();
          scrollThread(2300, 600, 3400);
        }),
      ).toBe(false);
      // It grew and nothing moved: what comes later is the reader's.
      expect(
        follows(() => {
          sized(620);
          frames(3);
          scrollThread(2300, 620, 3400);
        }),
      ).toBe(false);
      // A list that became lower moves nothing by itself.
      expect(
        follows(() => {
          sized(500);
          scrollThread(2300, 500, 3400);
        }),
      ).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('an item that arrives takes a reader a little above the end to it, and no one from further up', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const rows = STATES.anchoredBottom.items;
    const thread = (count: number): JSX.Element => (
      <List<Row> {...STATES.anchoredBottom} items={rows.slice(0, count)} />
    );
    cleanup();
    const view = renderWithProviders(thread(20));
    act(() => {
      handed().onLoad?.({ elapsedTimeInMs: 1 });
    });
    scrollThread(400, 500, 900);
    scrollThread(340, 500, 900);
    flash.scrollToEnd.mockClear();
    view.rerender(thread(21));
    contentGrows(1100);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    // Measured, it is higher than it was taken for: the list is still on its way to its end.
    contentGrows(1160);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
    scrollThread(660, 500, 1160);
    scrollThread(500, 500, 1160);
    view.rerender(thread(22));
    contentGrows(1300);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('follows many items that come at once and take the place of as many before them', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const rows = STATES.anchoredBottom.items;
    const page = (from: number): JSX.Element => (
      <List<Row> {...STATES.anchoredBottom} items={rows.slice(from, from + 10)} />
    );
    cleanup();
    const view = renderWithProviders(page(0));
    act(() => {
      handed().onLoad?.({ elapsedTimeInMs: 1 });
    });
    scrollThread(2800, 600, 3400);
    flash.scrollToEnd.mockClear();
    // The library keeps the first item in view where it is, far above the new end. The height is the same.
    view.rerender(page(6));
    scrollThread(1000, 600, 3400);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    // So it does when more come before the list has got there.
    view.rerender(page(12));
    scrollThread(200, 600, 3400);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
    // With nothing new, whoever goes up is a reader, and is left there, also as more come.
    scrollThread(2800, 600, 3400);
    scrollThread(2300, 600, 3400);
    view.rerender(page(18));
    scrollThread(1000, 600, 3400);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('a thread puts the item in the middle of the view back where it was, however the library moved it', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const rows = STATES.anchoredBottom.items;
    const held = { 0: rows.slice(0, 20), 5: rows.slice(5, 20) };
    const thread = (from: 0 | 5): JSX.Element => (
      <List<Row> {...STATES.anchoredBottom} items={held[from]} />
    );
    cleanup();
    const view = renderWithProviders(thread(5));
    act(() => {
      handed().onLoad?.({ elapsedTimeInMs: 1 });
    });
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    // The sixth of fifteen, which starts 40 under the top of the list.
    flash.heights = Array.from({ length: 15 }, () => 50);
    flash.offset = 210;
    flash.middle = 5;
    scrollThread(600, 200, 1_000);
    scrollThread(210, 200, 1_000);
    now.mockReturnValue(2_000);

    // Five older ones arrive. The library has gone down by what it took them for, 66 too little.
    flash.heights = [116, ...Array.from({ length: 19 }, () => 50)];
    flash.offset = 460;
    view.rerender(thread(0));
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 526, animated: false });
    // Once it stands there, nothing moves it again.
    flash.offset = 526;
    flash.scrollToOffset.mockClear();
    view.rerender(thread(0));
    expect(flash.scrollToOffset).not.toHaveBeenCalled();

    // Older ones go again, and only the next layout measures what is left: it is held until then.
    flash.middle = 10;
    scrollThread(526, 200, 1_300);
    now.mockReturnValue(2_500);
    flash.heights = Array.from({ length: 15 }, () => 50);
    flash.offset = 210;
    flash.late = true;
    view.rerender(thread(5));
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    flash.late = false;
    flash.heights = [116, ...Array.from({ length: 14 }, () => 50)];
    view.rerender(thread(5));
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 276, animated: false });

    // What stands over the first item goes away: the library does not reckon with it.
    flash.heights = [116, ...Array.from({ length: 19 }, () => 50)];
    flash.offset = 526;
    view.rerender(thread(0));
    scrollThread(526, 200, 1_300);
    now.mockReturnValue(3_000);
    flash.over = 40;
    view.rerender(thread(0));
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 566, animated: false });

    // A phone's list that still moves is left to its own way.
    flash.offset = 566;
    scrollThread(566, 200, 1_300);
    flash.scrollToOffset.mockClear();
    flash.over = 0;
    view.rerender(thread(0));
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    now.mockRestore();
  });

  it('a reader far up who asks for the last item is at the end again', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const thread = (request: number): JSX.Element => (
      <List<Row> {...STATES.anchoredBottom} scrollToEndRequest={request} />
    );
    cleanup();
    const view = renderWithProviders(thread(0));
    act(() => {
      handed().onLoad?.({ elapsedTimeInMs: 1 });
    });
    scrollThread(400, 500, 900);
    scrollThread(100, 500, 900);
    flash.scrollToEnd.mockClear();
    contentGrows(992);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
    // Their own message: what follows it before the list has arrived is shown too.
    view.rerender(thread(1));
    flash.scrollToEnd.mockClear();
    contentGrows(1060);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it('a list read in both directions takes nobody along to what is not its newest item', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const rows = STATES.anchoredBottom.items;
    const onReached = vi.fn();
    const onAtEndChange = vi.fn();
    const thread = (
      endsEarly: boolean,
      count: number,
      show: { seq: number; key: string | null } = { seq: 0, key: null },
      openAt: string | null = null,
    ): JSX.Element => (
      <List<Row>
        {...STATES.anchoredBottom}
        items={rows.slice(0, count)}
        scrollToEndRequest={0}
        later={{
          endsEarly,
          onReached,
          edge: <Text role="caption">Later</Text>,
          openAt,
          show,
          onAtEndChange,
        }}
      />
    );
    const drawn = (): void => {
      act(() => {
        handed().onLoad?.({ elapsedTimeInMs: 1 });
      });
    };
    cleanup();
    const view = renderWithProviders(thread(true, 20));
    drawn();
    flash.scrollToEnd.mockClear();
    // Near its last item it asks for what comes after, and says that this is not the end.
    act(() => {
      handed().onEndReached?.();
    });
    expect(onReached).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Later')).toBeTruthy();
    scrollThread(400, 500, 900);
    expect(onAtEndChange.mock.calls).toEqual([[false]]);
    view.rerender(thread(true, 24));
    contentGrows(1100);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
    // The last page came: now its end is the end, and what arrives is followed.
    view.rerender(thread(false, 24));
    expect(handed().onEndReached).toBeUndefined();
    scrollThread(600, 500, 1100);
    expect(onAtEndChange.mock.calls).toEqual([[false], [true]]);
    view.rerender(thread(false, 25));
    contentGrows(1200);
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    // The library alone never takes the reader along here.
    expect(handed().maintainVisibleContentPosition).toEqual({ startRenderingFromBottom: true });

    // An item that is asked for is shown once, as soon as the list holds it.
    flash.scrollToIndex.mockClear();
    const key = rows[25]?.id ?? '';
    view.rerender(thread(false, 25, { seq: 1, key }));
    expect(flash.scrollToIndex).not.toHaveBeenCalled();
    view.rerender(thread(false, 26, { seq: 1, key }));
    expect(flash.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(flash.scrollToIndex).toHaveBeenLastCalledWith(expect.objectContaining({ index: 25 }));
    view.rerender(thread(false, 27, { seq: 1, key }));
    expect(flash.scrollToIndex).toHaveBeenCalledTimes(1);

    // It opens at an item, a little under its top, and follows nothing from there.
    cleanup();
    renderWithProviders(thread(false, 30, { seq: 0, key: null }, rows[4]?.id ?? null));
    expect(handed().initialScrollIndex).toBe(4);
    drawn();
    flash.scrollToEnd.mockClear();
    contentGrows(2_000);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
  });

  it('a wish for the end that no item followed is over once the reader goes up', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const rows = STATES.anchoredBottom.items;
    const thread = (request: number, count: number): JSX.Element => (
      <List<Row>
        {...STATES.anchoredBottom}
        items={rows.slice(0, count)}
        scrollToEndRequest={request}
      />
    );
    cleanup();
    const view = renderWithProviders(thread(0, 20));
    act(() => {
      handed().onLoad?.({ elapsedTimeInMs: 1 });
    });
    view.rerender(thread(1, 20));
    scrollThread(400, 500, 900);
    scrollThread(100, 500, 900);
    flash.scrollToEnd.mockClear();
    view.rerender(thread(1, 21));
    contentGrows(1_000);
    expect(flash.scrollToEnd).not.toHaveBeenCalled();
  });

  it('remembers and recalls an offset by key', () => {
    rememberOffset('/x#list', 640);
    expect(recallOffset('/x#list')).toBe(640);
    expect(recallOffset('/never-seen#list')).toBeNull();
    rememberOffset('/x#list', 0);
    expect(recallOffset('/x#list')).toBe(0);
    rememberOffset('/x#list', 12);
    rememberOffset('/y#list', 900);
    expect(recallOffset('/x#list')).toBe(12);
    expect(recallOffset('/y#list')).toBe(900);
  });

  it('keeps its offset under its key and takes it back when it mounts again', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const key = '/offices#restore';
    const view = draw(<List<Row> {...STATES.ready} restoreKey={key} />);
    // Nothing kept yet: the list opens at its top and scrolls nowhere.
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    scrollTo(120);
    scrollTo(640);
    expect(recallOffset(key)).toBe(640);
    expect(view).toBeDefined();

    // Mounted again, it goes back before the first paint, at once and once.
    draw(<List<Row> {...STATES.ready} restoreKey={key} />);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 640, animated: false });
    scrollTo(700);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(recallOffset(key)).toBe(700);

    // A list that loads first goes back once its items are there.
    cleanup();
    flash.scrollToOffset.mockClear();
    const loaded = renderWithProviders(
      <List<Row> {...STATES.ready} status="loading" restoreKey={key} />,
    );
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    loaded.rerender(<List<Row> {...STATES.ready} restoreKey={key} />);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 700, animated: false });

    // Without a key nothing is kept and nothing is taken back.
    drawState('ready');
    scrollTo(333);
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    expect(recallOffset(key)).toBe(700);
  });

  it('shows what arrives before the first item at its top, and keeps its place further down', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const key = '/offices#arrivals';
    draw(<List<Row> {...STATES.ready} restoreKey={key} />);
    // At the top the library holds nothing in place, so an item put first is seen.
    expect(handed<Row>().maintainVisibleContentPosition).toEqual({ disabled: true });
    // Further down its default stands: the items in view stay where they are.
    scrollTo(640);
    expect(handed<Row>().maintainVisibleContentPosition).toBeUndefined();
    scrollTo(0);
    expect(handed<Row>().maintainVisibleContentPosition).toEqual({ disabled: true });
    // A list that opens where it was left keeps its place from its first frame.
    scrollTo(640);
    draw(<List<Row> {...STATES.ready} restoreKey={key} />);
    const frames = flash.props as FlashListProps<Row>[]; // recorded by the stand-in, as in handed()
    expect(frames.map((props) => props.maintainVisibleContentPosition)).toEqual(
      frames.map(() => undefined),
    );
  });

  it('its scroller has the same place-keeping setting in every frame, so a phone never rebuilds its views', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    // What reaches the scroller: the library's own setting, none where that is off, under the list's.
    const settings = (): unknown[] =>
      (flash.props as FlashListProps<Row>[]).map((props) => {
        const own = props.maintainVisibleContentPosition;
        const over: unknown = props.overrideProps?.maintainVisibleContentPosition;
        return over ?? (own?.disabled === true ? undefined : { ...own, minIndexForVisible: 0 });
      });
    draw(<List<Row> {...STATES.ready} restoreKey="/offices#views" />);
    scrollTo(24);
    scrollTo(0);
    scrollTo(640);
    expect(settings().length).toBeGreaterThan(3);
    expect(settings()).toEqual(settings().map(() => ({ minIndexForVisible: 0 })));
    // It goes by the header at the top, which has a height even while it is empty.
    expect(handed<Row>().ListHeaderComponentStyle).toEqual({ minHeight: rule.hairline });
    // A thread's own setting reaches the scroller as it is.
    draw(<List<Row> {...STATES.anchoredBottom} />);
    expect(handed<Row>().overrideProps?.maintainVisibleContentPosition).toBeUndefined();
  });

  it('takes its offset back when it is shown again after being hidden', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const key = '/offices#hidden';
    draw(<List<Row> {...STATES.ready} restoreKey={key} />);
    layOut(STATES.ready.testID, COMPACT[1]);
    scrollTo(480);
    expect(recallOffset(key)).toBe(480);

    // Under a pushed screen on the web it is not displayed: it measures nothing and its scroll
    // element is back at the top, which it neither keeps nor reports.
    layOut(STATES.ready.testID, 0);
    scrollTo(0, 0);
    expect(recallOffset(key)).toBe(480);
    expect(flash.scrollToOffset).not.toHaveBeenCalled();

    // Shown again, it goes back where it was at once. Its items measured nothing while it was
    // hidden, so the page puts it at its top first, which it does not keep either.
    layOut(STATES.ready.testID, COMPACT[1]);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 480, animated: false });
    scrollTo(0);
    expect(recallOffset(key)).toBe(480);
    // Once the library has measured its items again, before they are painted, it goes back again.
    act(() => {
      handed().onCommitLayoutEffect?.();
    });
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 480, animated: false });
    scrollTo(480);
    // Back where it was, it goes nowhere on its own and keeps what it is scrolled to.
    act(() => {
      handed().onCommitLayoutEffect?.();
    });
    layOut(STATES.ready.testID, COMPACT[1]);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
    scrollTo(500);
    expect(recallOffset(key)).toBe(500);

    // Where the page kept its offset, the first scroll back there settles it: nothing moves later.
    layOut(STATES.ready.testID, 0);
    layOut(STATES.ready.testID, COMPACT[1]);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(3);
    scrollTo(500);
    act(() => {
      handed().onCommitLayoutEffect?.();
    });
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(3);

    // Without a key it keeps its own offset all the same.
    draw(<List<Row> {...STATES.ready} />);
    layOut(STATES.ready.testID, COMPACT[1]);
    scrollTo(200);
    layOut(STATES.ready.testID, 0);
    layOut(STATES.ready.testID, COMPACT[1]);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 200, animated: false });
  });

  it('is back at its offset in the commit that puts its screen in front again', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const key = '/offices#in-front';
    const under = (focused: boolean): JSX.Element => (
      <ScreenFocusScope focused={focused}>
        <List<Row> {...STATES.ready} restoreKey={key} />
      </ScreenFocusScope>
    );
    cleanup();
    flash.props = [];
    views.props = [];
    flash.scrollToOffset.mockClear();
    flash.layout.mockClear();
    const view = renderWithProviders(under(true));
    layOut(STATES.ready.testID, COMPACT[1]);
    scrollTo(480);

    // Another screen covers it: it is not displayed, and its scroll element is back at the top.
    view.rerender(under(false));
    layOut(STATES.ready.testID, 0);
    scrollTo(0, 0);
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    expect(flash.layout).not.toHaveBeenCalled();

    // In front again: within that commit, before the page reports any resize, the library is
    // asked to lay its items out and the list goes back where it was.
    view.rerender(under(true));
    expect(flash.layout).toHaveBeenCalledTimes(1);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 480, animated: false });
    // The layout it asked for ends with its items measured: it goes back once more, there.
    act(() => {
      handed().onCommitLayoutEffect?.();
    });
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 480, animated: false });

    // The resize the page reports a frame later moves nothing again, and nothing stays pending:
    // the next scroll is kept.
    layOut(STATES.ready.testID, COMPACT[1]);
    act(() => {
      handed().onCommitLayoutEffect?.();
    });
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
    expect(flash.layout).toHaveBeenCalledTimes(1);
    scrollTo(480);
    scrollTo(520);
    expect(recallOffset(key)).toBe(520);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);

    // A screen that was covered and never hidden, as on a phone, is left as it is.
    view.rerender(under(false));
    view.rerender(under(true));
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
    expect(flash.layout).toHaveBeenCalledTimes(1);

    // Hidden at its top, it has nothing to take back.
    scrollTo(0);
    view.rerender(under(false));
    layOut(STATES.ready.testID, 0);
    view.rerender(under(true));
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
    expect(flash.layout).toHaveBeenCalledTimes(1);
    layOut(STATES.ready.testID, COMPACT[1]);
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);
  });

  it('scrolls to the top on a reselect of its tab', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const inShell = (active: 'explore' | 'campaigns'): JSX.Element => (
      <ShellLayout {...SHELL_STATES.signedIn} active={active} breakpoint="compact">
        <List<Row> {...STATES.ready} />
      </ShellLayout>
    );
    cleanup();
    const view = renderWithProviders(inShell('explore'));
    flash.scrollToOffset.mockClear();
    emitReselect('campaigns');
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
    emitReselect('explore');
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: true });
    // It keeps the tab it first drew under while another is the active one.
    view.rerender(inShell('campaigns'));
    emitReselect('campaigns');
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(1);
    emitReselect('explore');
    expect(flash.scrollToOffset).toHaveBeenCalledTimes(2);

    // Under reduced motion it jumps.
    draw(inShell('explore'), { reducedMotion: true });
    emitReselect('explore');
    expect(flash.scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
    // Outside any shell there is no tab to choose again.
    drawState('ready');
    emitReselect('explore');
    expect(flash.scrollToOffset).not.toHaveBeenCalled();
  });

  it('reports half-visible items immediately without changing video activation', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const onVisibleChange = vi.fn();
    draw(<List<Row> {...STATES.ready} onVisibleChange={onVisibleChange} />);
    expect(handed().viewabilityConfig).toEqual({
      itemVisiblePercentThreshold: 50,
      minimumViewTime: 0,
    });
    expect(video.visibleThreshold).toBe(60);
    const rows = STATES.ready.items;
    see(
      [rows[2], rows[3]].filter((row) => row !== undefined),
      rows,
    );
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-3', 'office-4']);
    see<Row>([], rows);
    expect(onVisibleChange).toHaveBeenLastCalledWith([]);
    // The same constant at every render, so the library never sees it change.
    const before = handed().viewabilityConfig;
    see<Row>([], rows);
    expect(handed().viewabilityConfig).toBe(before);

    // A list nobody asked about its items does not watch them.
    drawState('ready');
    expect(handed().onViewableItemsChanged).toBeNull();
  });

  it('reports a card replaced at a visible index, which the library does not', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const onVisibleChange = vi.fn();
    const rows = STATES.ready.items;
    const list = (items: readonly Row[]) => (
      <List<Row> {...STATES.ready} items={items} onVisibleChange={onVisibleChange} />
    );
    cleanup();
    flash.props = [];
    views.props = [];
    const view = renderWithProviders(list(rows));
    see(
      [rows[0], rows[1]].filter((row) => row !== undefined),
      rows,
    );
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-1', 'office-2']);

    // A hide takes the first card away: indices 0 and 1 now hold the next two cards.
    const hidden = rows.slice(1);
    view.rerender(list(hidden));
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-2', 'office-3']);
    // A refresh puts a new card at index 0.
    const first = hidden[0];
    if (first === undefined) throw new Error('missing row');
    const refreshed = [{ ...first, id: 'office-new' }, ...hidden.slice(1)];
    view.rerender(list(refreshed));
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-new', 'office-3']);
    // The same cards in a new array change nothing.
    const calls = onVisibleChange.mock.calls.length;
    view.rerender(list([...refreshed]));
    expect(onVisibleChange).toHaveBeenCalledTimes(calls);
    // The library's own report still wins.
    see(
      [refreshed[2], refreshed[3]].filter((row) => row !== undefined),
      refreshed,
    );
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-4', 'office-5']);
  });

  it('a thread calls nothing seen that took the place of another row, and has the library look again', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const onVisibleChange = vi.fn();
    const [row] = STATES.ready.items;
    if (row === undefined) throw new Error('missing row');
    const rows = (from: number, to: number): Row[] =>
      Array.from({ length: to - from }, (_, at) => ({ ...row, id: `row-${String(from + at)}` }));
    const list = (items: readonly Row[]) => (
      <List<Row>
        {...STATES.ready}
        anchor="bottom"
        items={items}
        onVisibleChange={onVisibleChange}
      />
    );
    cleanup();
    flash.props = [];
    const held = rows(0, 10);
    const view = renderWithProviders(list(held));
    see(held.slice(7, 9), held);
    expect(onVisibleChange).toHaveBeenLastCalledWith(['row-7', 'row-8']);
    onVisibleChange.mockClear();
    flash.recomputeViewableItems.mockClear();
    // The oldest five go as five newer ones come: the same numbers are other rows now.
    view.rerender(list(rows(5, 15)));
    expect(onVisibleChange).not.toHaveBeenCalled();
    // One of the two goes: the other is still on screen, and what stands there now is not known.
    const newer = rows(8, 18);
    view.rerender(list(newer));
    expect(onVisibleChange.mock.calls).toEqual([[['row-8']]]);
    expect(flash.recomputeViewableItems).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(flash.recomputeViewableItems).toHaveBeenCalledTimes(1);
    // What the library then finds stands.
    see(newer.slice(0, 2), newer);
    expect(onVisibleChange).toHaveBeenLastCalledWith(['row-8', 'row-9']);
    view.unmount();
    vi.useRealTimers();
  });

  it('sees all of a thread that is shorter than its list, of which the library sees nothing', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const later = (): void => {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    };
    const rows = STATES.ready.items;
    const keys = rows.map(({ id }) => id);
    const onVisibleChange = vi.fn();
    const list = (items: readonly Row[], anchor: 'top' | 'bottom' = 'bottom') => (
      <List<Row>
        {...STATES.ready}
        anchor={anchor}
        items={items}
        onVisibleChange={onVisibleChange}
      />
    );
    cleanup();
    flash.props = [];
    views.props = [];
    flash.recomputeViewableItems.mockClear();
    const view = renderWithProviders(list(rows.slice(0, 2)));
    layOut(STATES.ready.testID, 500);
    contentGrows(200);
    expect(onVisibleChange).not.toHaveBeenCalled();
    later();
    expect(onVisibleChange).toHaveBeenLastCalledWith(keys.slice(0, 2));
    // One arrives, and nothing scrolls.
    view.rerender(list(rows.slice(0, 3)));
    later();
    expect(onVisibleChange).toHaveBeenLastCalledWith(keys.slice(0, 3));
    expect(flash.recomputeViewableItems).not.toHaveBeenCalled();
    // Longer than the list it scrolls, and the library is asked.
    contentGrows(501);
    later();
    expect(flash.recomputeViewableItems).toHaveBeenCalledTimes(1);
    view.unmount();
    flash.recomputeViewableItems.mockClear();
    onVisibleChange.mockClear();
    renderWithProviders(list(rows, 'top'));
    contentGrows(200);
    later();
    expect(onVisibleChange).not.toHaveBeenCalled();
    expect(flash.recomputeViewableItems).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('a message of a thread that is longer than the list is seen once it fills half of the list', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const onVisibleChange = vi.fn();
    const rows = STATES.ready.items;
    draw(<List<Row> {...STATES.ready} anchor="bottom" onVisibleChange={onVisibleChange} />);
    const [pair] = handed<Row>().viewabilityConfigCallbackPairs ?? [];
    expect(pair?.viewabilityConfig).toEqual({
      viewAreaCoveragePercentThreshold: 50,
      minimumViewTime: 0,
    });
    const fills = (at: readonly number[]): void => {
      act(() => {
        pair?.onViewableItemsChanged?.({
          viewableItems: at.flatMap((index) => {
            const row = rows[index];
            return row === undefined ? [] : [token(row, index)];
          }),
          changed: [],
        });
      });
    };
    // Neither measure takes back what the other sees.
    fills([2]);
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-3']);
    see(
      [rows[1]].filter((row) => row !== undefined),
      rows,
    );
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-2', 'office-3']);
    fills([]);
    expect(onVisibleChange).toHaveBeenLastCalledWith(['office-2']);
  });

  it('video viewability is 60%', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    draw(clipList({ videoOf }));
    const pairs = handed<Clip>().viewabilityConfigCallbackPairs;
    expect(pairs).toHaveLength(2);
    expect(pairs?.[0]?.viewabilityConfig).toEqual({
      itemVisiblePercentThreshold: videoFake.visibleThreshold,
    });
    // An item taller than the list is in view once it fills as much of the list.
    expect(pairs?.[1]?.viewabilityConfig).toEqual({
      viewAreaCoveragePercentThreshold: videoFake.visibleThreshold,
    });
    expect(videoFake.visibleThreshold).toBe(60);
    // Without videoOf there is no video pair.
    draw(clipList({ onVisibleChange: () => undefined }));
    expect(handed<Clip>().viewabilityConfigCallbackPairs).toBeUndefined();
    draw(clipList());
    expect(handed<Clip>().viewabilityConfigCallbackPairs).toBeUndefined();
  });

  it('one active cell', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    draw(clipList({ videoOf }));
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'false', 'false', 'false']);
    // A list that has not been scrolled is at rest: its first report activates at once.
    seeVideos([B, C], CLIPS);
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'true', 'false', 'false']);
    // Outside any list nothing is active.
    draw(<Playing id="b" />);
    expect(playing('b')).toBe('false');
  });

  it('a video taller than the list plays once it fills the list', () => {
    setViewport(1280, 600);
    flash.standIn = true;
    draw(clipList({ videoOf }));
    // A card taller than a short window never shows six tenths of itself: nothing by that measure.
    seeVideos([], CLIPS);
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'false', 'false', 'false']);
    // It fills six tenths of the list, and plays.
    seeVideos([B], CLIPS, true);
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'true', 'false', 'false']);
    // In view by both measures, it is one item, and the first in the list's order is the active one.
    seeVideos([D, B], CLIPS);
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'true', 'false', 'false']);
    // It stays while either measure holds it, and gives way when neither does.
    seeVideos([D], CLIPS);
    expect(playing('b')).toBe('true');
    seeVideos([], CLIPS, true);
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'false', 'false', 'true']);
  });

  it('the next video is preloaded', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    function Clips({ items }: { items: readonly Clip[] }): JSX.Element {
      return (
        <List<Clip>
          items={items}
          renderItem={(item) => <Playing id={item.id} />}
          keyOf={(item) => item.id}
          status="ready"
          testID="probe.list"
          videoOf={videoOf}
        />
      );
    }
    cleanup();
    flash.props = [];
    const preload = vi.spyOn(video.controller, 'preload');
    const view = renderWithProviders(<Clips items={CLIPS} />);
    seeVideos([B, C], CLIPS);
    expect(videoFake.calls).toEqual([{ op: 'preload', itemId: 'video-d' }]);
    expect(preload).toHaveBeenLastCalledWith('video-d', {
      uri: 'https://media.example/d.mp4',
      cacheKey: 'video-d',
    });
    const pairs = handed<Clip>().viewabilityConfigCallbackPairs;
    const withoutD: readonly Clip[] = [A, B, C, { ...D, video: null }];
    // d loses its video: it is no longer the next one, and the clip loaded ahead is dropped.
    view.rerender(<Clips items={withoutD} />);
    expect(videoFake.calls).toEqual([
      { op: 'preload', itemId: 'video-d' },
      { op: 'cancelPreload', itemId: 'video-d' },
    ]);
    expect(playing('b')).toBe('true');
    // the pairs array is stable
    expect(handed<Clip>().viewabilityConfigCallbackPairs).toBe(pairs);
    // Unmounting drops the current preload.
    view.rerender(<Clips items={CLIPS} />);
    expect(videoFake.calls.at(-1)).toEqual({ op: 'preload', itemId: 'video-d' });
    view.unmount();
    expect(videoFake.calls.at(-1)).toEqual({ op: 'cancelPreload', itemId: 'video-d' });
  });

  it('the pairs array is stable', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    draw(clipList({ videoOf }));
    const first = handed<Clip>().viewabilityConfigCallbackPairs;
    seeVideos([B], CLIPS);
    scrollTo(40);
    expect(handed<Clip>().viewabilityConfigCallbackPairs).toBe(first);
  });

  it('makes one video active each time the list settles, and loads the next ahead', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    vi.useFakeTimers();
    draw(clipList({ videoOf }));
    scrollTo(0);
    seeVideos([B, C], CLIPS);
    // Scroll events keep the list from settling: the wait starts again at each one.
    for (let step = 0; step < 5; step += 1) {
      act(() => {
        vi.advanceTimersByTime(200);
      });
      scrollTo(step * 40);
    }
    expect(playing('b')).toBe('false');
    expect(videoFake.calls).toEqual([]);
    // The end of the momentum settles it at once.
    momentumEnd();
    expect(playing('b')).toBe('true');
    expect(videoFake.calls).toEqual([{ op: 'preload', itemId: 'video-d' }]);
    // The wait that was running is over: nothing more happens when its time comes.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(videoFake.calls).toHaveLength(1);

    // Scrolling on: b leaves the view and stops at once, before the list settles.
    scrollTo(300);
    seeVideos([D], CLIPS);
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'false', 'false', 'false']);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    // The clip loaded ahead becomes the active one: it is not dropped.
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'false', 'false', 'true']);
    expect(videoFake.calls).toHaveLength(1);

    // Back at the first video, the next is loaded ahead again; with no video in view nothing plays.
    scrollTo(0);
    seeVideos([A, B], CLIPS);
    momentumEnd();
    expect(playing('b')).toBe('true');
    expect(videoFake.calls.slice(1)).toEqual([{ op: 'preload', itemId: 'video-d' }]);
    scrollTo(-10);
    seeVideos([A], CLIPS);
    momentumEnd();
    expect(CLIPS.map((clip) => playing(clip.id))).toEqual(['false', 'false', 'false', 'false']);
    expect(videoFake.calls.slice(2)).toEqual([{ op: 'cancelPreload', itemId: 'video-d' }]);
  });

  it('drops a clip it loaded ahead when it goes away', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    vi.useFakeTimers();
    draw(clipList({ videoOf }));
    seeVideos([B], CLIPS);
    expect(videoFake.calls).toEqual([{ op: 'preload', itemId: 'video-d' }]);
    cleanup();
    expect(videoFake.calls).toEqual([
      { op: 'preload', itemId: 'video-d' },
      { op: 'cancelPreload', itemId: 'video-d' },
    ]);
    // A wait that was running when the list went away does nothing.
    draw(clipList({ videoOf }));
    scrollTo(10);
    seeVideos([B], CLIPS);
    cleanup();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(videoFake.calls).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never reaches the video module without videoOf', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    vi.useFakeTimers();
    const preload = vi.spyOn(video.controller, 'preload');
    const cancel = vi.spyOn(video.controller, 'cancelPreload');
    draw(clipList({ onVisibleChange: () => undefined }));
    see([B, C], CLIPS);
    scrollTo(200);
    act(() => {
      handed().onMomentumScrollEnd?.({} as ScrollEvent); // the list reads nothing of it
      vi.advanceTimersByTime(1000);
    });
    cleanup();
    expect(preload).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(videoFake.calls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('has a label and a role', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      for (const control of root.querySelectorAll<HTMLElement>(
        'a, button, [role="button"], [role="link"]',
      )) {
        expect(control.getAttribute('role') ?? control.tagName.toLowerCase(), state).toBe('button');
        expect(control.getAttribute('aria-label'), state).toMatch(/^[A-Z]/);
      }
      // The list itself takes no role: its rows and its states carry their own.
      expect(root.getAttribute('role'), state).toBeNull();
    }
  });

  it('its scroll element is a named Tab stop with the focus ring on the web', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const root = drawState(state, { theme });
        const stops = root.querySelectorAll<HTMLElement>('[tabindex="0"]');
        const scrolls = [...stops].filter((element) => element.getAttribute('role') === 'group');
        if (state === 'loading' || state === 'loadingRows' || state === 'empty') {
          // Skeletons and the empty state scroll nothing.
          expect(scrolls, state).toHaveLength(0);
          continue;
        }
        expect(scrolls, state).toHaveLength(1);
        const scroll = scrolls[0];
        if (scroll === undefined) throw new Error('no scroll element');
        expect(scroll.getAttribute('aria-label'), state).toBe('Scrolling list');
        // The element that scrolls is the one that takes focus.
        expect(scroll.style.overflowY || getComputedStyle(scroll).overflowY, state).toMatch(
          /^(auto|scroll)$/,
        );
        expect(scroll.style.outlineStyle, state).toBe('');
        act(() => {
          scroll.focus();
        });
        expect(document.activeElement, state).toBe(scroll);
        expect(scroll.style.outlineStyle, state).toBe('solid');
        expect(scroll.style.outlineWidth, state).toBe(`${String(rule.focus)}px`);
        expect(scroll.style.outlineColor, state).toBe(written(color[theme].focusRing));
        // It fills the box that clips it, so the ring sits inside its edge.
        expect(scroll.style.outlineOffset, state).toBe(
          `${String(-(rule.focus + rule.focusGap))}px`,
        );
        act(() => {
          scroll.blur();
        });
        expect(scroll.style.outlineStyle, state).toBe('');
      }
    }
  });

  it('is no Tab stop while its box shows all it holds, and is one again when it holds more', () => {
    setViewport(...COMPACT);
    const measured = { box: 400, held: 400 };
    // Every view's layout is read through an observer of the same kind, made once and kept: the
    // stand-in answers all of them, and a change is told with no entry.
    const watchers: ((entries: readonly unknown[]) => void)[] = [];
    class Sizes {
      constructor(changed: (entries: readonly unknown[]) => void) {
        watchers.push(changed);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', Sizes);
    const box = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get');
    const held = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get');
    box.mockImplementation(() => measured.box);
    held.mockImplementation(() => measured.held);
    try {
      const root = drawState('ready');
      const scrolls = (): HTMLElement[] =>
        [...root.querySelectorAll<HTMLElement>('*')].filter((element) =>
          /^(auto|scroll)$/.test(element.style.overflowY || getComputedStyle(element).overflowY),
        );
      expect(scrolls()).toHaveLength(1);
      const scroll = scrolls()[0];
      if (scroll === undefined) throw new Error('no scroll element');
      expect(scroll.getAttribute('tabindex')).toBeNull();
      expect(scroll.getAttribute('role')).toBeNull();
      expect(scroll.getAttribute('aria-label')).toBeNull();
      measured.held = 900;
      act(() => {
        for (const changed of watchers) changed([]);
      });
      expect(scroll.getAttribute('tabindex')).toBe('0');
      expect(scroll.getAttribute('role')).toBe('group');
      expect(scroll.getAttribute('aria-label')).toBe('Scrolling list');
      measured.held = 400;
      act(() => {
        for (const changed of watchers) changed([]);
      });
      expect(scroll.getAttribute('tabindex')).toBeNull();
    } finally {
      box.mockRestore();
      held.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const expected: Record<StateName, string[]> = {
      loading: [],
      loadingRows: [],
      ready: [],
      loadingMore: [],
      moreFailed: ['gallery.list-more-failed-retry-more'],
      end: [],
      empty: [],
      dotted: [],
      // The pull round the list, where a pull is a gesture of the device, and its parts.
      withRefresh: [
        'gallery.list-with-refresh-pull',
        'gallery.list-with-refresh-pull-band',
        'gallery.list-with-refresh-pull-indicator',
        'gallery.list-with-refresh-pull-square',
        'gallery.list-with-refresh-pull-check',
        'gallery.list-with-refresh-pull-content',
      ],
      spanned: [],
      anchoredBottom: [],
      anchoredBottomMoreFailed: ['gallery.list-anchored-bottom-more-failed-retry-more'],
    };
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      expect(root.getAttribute('data-testid'), state).toBe(STATES[state].testID);
      const ids = [...root.querySelectorAll('[data-testid]')].map((element) =>
        element.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual(expected[state]);
      for (const id of ids) {
        expect(id, state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // The skeletons of a loading list hold still; nothing else in a list moves by itself.
    for (const state of ['loading', 'loadingRows', 'loadingMore'] as const) {
      const root = drawState(state, { reducedMotion: true });
      const skeletons = within(root).getAllByRole('progressbar');
      act(() => {
        vi.advanceTimersByTime(600);
      });
      for (const skeleton of skeletons) {
        expect(['', '1'], state).toContain(skeleton.style.opacity);
      }
    }
    // Where motion is allowed they pulse together.
    const root = drawState('loading');
    act(() => {
      vi.advanceTimersByTime(600);
    });
    const opacities = within(root)
      .getAllByRole('progressbar')
      .map((skeleton) => skeleton.style.opacity);
    expect(new Set(opacities).size).toBe(1);
    expect(Number(opacities[0])).toBeLessThan(1);
  });

  it('pull mounts on phones only', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const onRefresh = vi.fn();
    const rows = STATES.ready;
    // Where a pull is a gesture of the device, the list stands inside the pull.
    hapticsFake.setSupported(true);
    const pulled = draw(<List<Row> {...rows} testID="probe.list" onRefresh={onRefresh} />);
    const pull = screen.getByTestId('probe.list-pull');
    expect(screen.getByTestId('probe.list').contains(pull)).toBe(true);
    expect(pull.querySelector('[data-stand-in="list"]')).not.toBeNull();
    // Its scroll view is the list's own, with the platform's overscroll off.
    expect(typeof handed<Row>().renderScrollComponent).toBe('function');
    // At rest nothing of it shows, and nothing has been refreshed.
    expect(screen.getByTestId('probe.list-pull-band').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('probe.list-pull-content').style.transform).toBe('translateY(0px)');
    expect(onRefresh).not.toHaveBeenCalled();
    const cells = pulled.querySelectorAll('[data-cell]').length;
    expect(cells).toBe(rows.items.length);

    // Elsewhere the list renders as it does without a refresh.
    hapticsFake.setSupported(false);
    const flat = draw(<List<Row> {...rows} testID="probe.list" onRefresh={onRefresh} />);
    expect(screen.queryByTestId('probe.list-pull')).toBeNull();
    expect(handed<Row>().renderScrollComponent).toBeUndefined();
    const withRefresh = flat.innerHTML;
    expect(draw(<List<Row> {...rows} testID="probe.list" />).innerHTML).toBe(withRefresh);

    // And without a refresh there is no pull anywhere.
    hapticsFake.setSupported(true);
    draw(<List<Row> {...rows} testID="probe.list" />);
    expect(screen.queryByTestId('probe.list-pull')).toBeNull();
    expect(handed<Row>().renderScrollComponent).toBeUndefined();
    // A list that draws no items has nothing to pull.
    draw(<List<Row> {...STATES.loading} testID="probe.list" onRefresh={onRefresh} />);
    expect(screen.queryByTestId('probe.list-pull')).toBeNull();
    draw(<List<Row> {...STATES.empty} testID="probe.list" onRefresh={onRefresh} />);
    expect(screen.queryByTestId('probe.list-pull')).toBeNull();
  });

  it('the pull is given the caller’s refreshing, false when absent', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    vi.useFakeTimers();
    const watch = (): number[] => {
      const seen: number[] = [];
      for (let elapsed = 0; elapsed < 1200; elapsed += 100) {
        act(() => {
          vi.advanceTimersByTime(100);
        });
        const drawn = screen.getByTestId('probe.list-pull-square').style.opacity;
        seen.push(drawn === '' ? 1 : Number(drawn));
      }
      return seen;
    };
    // A refresh that did not come from a pull draws nothing, running or not.
    draw(<List<Row> {...STATES.ready} testID="probe.list" onRefresh={() => undefined} />);
    expect(new Set(watch())).toEqual(new Set([1]));
    draw(
      <List<Row>
        {...STATES.ready}
        testID="probe.list"
        onRefresh={() => undefined}
        refreshing={true}
      />,
    );
    expect(new Set(watch())).toEqual(new Set([1]));
    expect(screen.getByTestId('probe.list-pull-content').style.transform).toBe('translateY(0px)');
  });

  it('refresh is an accessibility action', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const onRefresh = vi.fn();
    // On every device, with the pull or without it, and in every state of the list.
    for (const supported of [true, false]) {
      for (const state of ['ready', 'loading', 'empty'] as const) {
        hapticsFake.setSupported(supported);
        onRefresh.mockClear();
        draw(<List<Row> {...STATES[state]} testID="probe.list" onRefresh={onRefresh} />);
        const { actions, dispatch } = containerActions('probe.list');
        const name = `${state} ${String(supported)}`;
        expect(actions, name).toEqual([{ name: 'refresh', label: 'Refresh' }]);
        // Another action is not the list's.
        dispatch?.({ nativeEvent: { actionName: 'activate' } });
        expect(onRefresh, name).not.toHaveBeenCalled();
        dispatch?.({ nativeEvent: { actionName: 'refresh' } });
        expect(onRefresh, name).toHaveBeenCalledTimes(1);
      }
    }
    // Without a refresh the container offers nothing.
    draw(<List<Row> {...STATES.ready} testID="probe.list" />);
    const none = containerActions('probe.list');
    expect(none.actions).toBeUndefined();
    expect(none.dispatch).toBeUndefined();
  });

  it('span', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    drawState('spanned');
    expect(handed<Row>().numColumns).toBe(2);
    // The third item lies across both columns, and every other item takes one.
    expect(STATES.spanned.items.map((item, index) => spanOfItem(item, index, 2))).toEqual([
      1, 1, 2, 1, 1, 1,
    ]);
    // Never more columns than the list has.
    const first = STATES.ready.items[0];
    if (first === undefined) {
      throw new Error('the fixtures hold no row');
    }
    for (const [columns, expected] of [
      [1, 1],
      [2, 2],
      [3, 3],
    ] as const) {
      draw(<List<Row> {...STATES.ready} testID="probe.list" columns={columns} spanOf={() => 3} />);
      expect(spanOfItem(first, 0, columns), String(columns)).toBe(expected);
    }
    // Without spanOf the list asks the library for nothing.
    drawState('ready');
    expect(handed<Row>().overrideItemLayout).toBeUndefined();
  });
});

/** Reports the shortcuts the registry lists each time they change. */
function ActiveProbe({ onList }: { onList: (list: readonly ActiveShortcut[]) => void }): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    onList(list);
  }, [list, onList]);
  return null;
}

/** A cell's content that writes out its cell's focus, and tells when it mounts. */
function FocusProbe({ id, onMount }: { id: string; onMount?: () => void }): JSX.Element {
  const focus = useListItemFocus();
  // The case hands the same function on every render, so this runs once per mount.
  useEffect(() => {
    onMount?.();
  }, [onMount]);
  return (
    <Text role="body" testID={`probe.focus-${id}`}>
      {String(focus)}
    </Text>
  );
}

function focusOf(id: string): string | null {
  return screen.getByTestId(`probe.focus-${id}`).textContent;
}

/** Hands the scope's mover to the case. */
function MoverProbe({ onMover }: { onMover: (focusKey: (key: string) => void) => void }): null {
  const { focusKey } = useListKeyboardScope();
  useEffect(() => {
    onMover(focusKey);
  }, [focusKey, onMover]);
  return null;
}

const CELL_KEYS = ['a', 'b', 'c'] as const;

/** Three cells in one scope, rendered directly: jsdom lays out no library list. */
function Cells({
  active = true,
  keys = CELL_KEYS,
  onMount,
  children,
}: {
  active?: boolean;
  keys?: readonly string[];
  onMount?: () => void;
  children?: ReactNode;
}): JSX.Element {
  return (
    <ListKeyboardScope active={active}>
      {keys.map((key, index) => (
        <ListCell key={key} itemKey={key} position={index + 1} testID="feed.list-cell">
          <FocusProbe id={key} {...(key === 'b' && onMount !== undefined ? { onMount } : {})} />
          {createElement('button', { type: 'button', 'data-testid': `probe.inner-${key}` })}
        </ListCell>
      ))}
      {children}
    </ListKeyboardScope>
  );
}

function cellsOf(): HTMLElement[] {
  return screen.getAllByTestId('feed.list-cell');
}

function cell(index: number): HTMLElement {
  const found = cellsOf()[index];
  if (found === undefined) throw new Error(`no cell ${String(index)}`);
  return found;
}

function pressKey(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

describe('a C-List that lies under what its screen draws over it', () => {
  it('keeps that room free above everything it draws, in every state, and says where it stands', () => {
    flash.standIn = true;
    const onScroll = vi.fn<(offset: number, most: number) => void>();
    const under = (props: ListProps<Row>, room: number): HTMLElement => {
      draw(
        <ListUnderContext.Provider value={{ room, onScroll }}>
          <List<Row> {...props} />
        </ListUnderContext.Provider>,
      );
      return screen.getByTestId(props.testID);
    };
    for (const state of [STATES.loading, STATES.ready, STATES.empty]) {
      expect(under(state, 172).querySelector('[style*="height: 172px"]')).not.toBeNull();
      expect(under(state, 0).querySelector('[style*="height: 172px"]')).toBeNull();
    }
    under(STATES.ready, 172);
    scrollThread(300, 844, 2844);
    expect(onScroll).toHaveBeenLastCalledWith(300, 2000);
  });
});

describe('C-List keyboard items', () => {
  it('names each cell by its place in the list', () => {
    renderWithProviders(<Cells />);
    expect(cellsOf().map((each) => each.getAttribute('aria-label'))).toEqual([
      'Item 1',
      'Item 2',
      'Item 3',
    ]);
  });

  it('nextFocusIndex', () => {
    const table: readonly [number | null, 1 | -1, number, number | null, number | null][] = [
      [null, 1, 10, 3, 3],
      [null, -1, 10, null, 0],
      [0, 1, 10, 0, 1],
      [1, -1, 10, 0, 0],
      [0, -1, 10, 0, null],
      [9, 1, 10, 5, null],
      [4, 1, 5, 0, null],
    ];
    for (const [current, delta, count, firstVisible, expected] of table) {
      expect(
        nextFocusIndex(current, delta, count, firstVisible),
        `${String(current)} ${String(delta)} ${String(count)} ${String(firstVisible)}`,
      ).toBe(expected);
    }
  });

  it('J and K register only with keyboardItems, items and an active list', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const keysOf = (more: Partial<ListProps<Clip>>): readonly string[] => {
      const lists: (readonly ActiveShortcut[])[] = [];
      draw(
        <>
          {clipList(more)}
          <ActiveProbe
            onList={(list) => {
              lists.push(list);
            }}
          />
        </>,
      );
      return (lists.at(-1) ?? []).map((entry) => entry.key);
    };
    expect(keysOf({ keyboardItems: false })).not.toContain('j');
    expect(keysOf({ keyboardItems: true, items: [] })).not.toContain('j');
    expect(keysOf({ keyboardItems: true, keyboardActive: false })).not.toContain('j');
    expect(keysOf({ keyboardItems: true, keyboardActive: false })).not.toContain('k');

    const lists: (readonly ActiveShortcut[])[] = [];
    draw(
      <>
        {clipList({ keyboardItems: true, items: [A, B, C] })}
        <ActiveProbe
          onList={(list) => {
            lists.push(list);
          }}
        />
      </>,
    );
    expect(lists.at(-1)?.filter((entry) => entry.key === 'j' || entry.key === 'k')).toEqual([
      { key: 'j', description: 'Next item' },
      { key: 'k', description: 'Previous item' },
    ]);
  });

  it('cells are one focus group each', () => {
    draw(<Cells />);
    const cells = cellsOf();
    expect(cells).toHaveLength(3);
    for (const each of cells) {
      expect(each.getAttribute('role')).toBe('group');
      expect(each.tabIndex).toBe(0);
      // Neither its own style nor the sheet the page writes gives it room, ground or a ring.
      const style = getComputedStyle(each);
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        expect(each.style[`padding${side}`], `padding${side}`).toBe('');
        expect(each.style[`margin${side}`], `margin${side}`).toBe('');
        expect(['', '0px'], `padding${side}`).toContain(style[`padding${side}`]);
        expect(['', '0px'], `margin${side}`).toContain(style[`margin${side}`]);
      }
      expect(each.style.backgroundColor).toBe('');
      expect(['', 'transparent', 'rgba(0, 0, 0, 0)']).toContain(style.backgroundColor);
      expect(each.style.outlineStyle).toBe('');
      expect(['', 'none']).toContain(style.outlineStyle);
    }
  });

  it('useListItemFocus follows focus', () => {
    draw(<Cells />);
    expect(focusOf('b')).toBe('null');
    act(() => {
      cell(1).focus();
    });
    expect(focusOf('b')).toBe('self');
    act(() => {
      screen.getByTestId('probe.inner-b').focus();
    });
    expect(focusOf('b')).toBe('within');
    act(() => {
      screen.getByTestId('probe.inner-b').blur();
    });
    expect(focusOf('b')).toBe('null');
    expect(focusOf('a')).toBe('null');
    expect(focusOf('c')).toBe('null');
  });

  it('an inactive scope answers null and keeps its cells', () => {
    const mounted = vi.fn();
    cleanup();
    const view = renderWithProviders(<Cells onMount={mounted} />);
    act(() => {
      cell(1).focus();
    });
    expect(focusOf('b')).toBe('self');
    view.rerender(<Cells onMount={mounted} active={false} />);
    expect(focusOf('b')).toBe('null');
    expect(mounted).toHaveBeenCalledTimes(1);
    view.rerender(<Cells onMount={mounted} active={true} />);
    expect(focusOf('b')).toBe('self');
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('focusKey moves focus to a mounted cell', () => {
    let focusKey: (key: string) => void = () => undefined;
    const onMover = (mover: (key: string) => void): void => {
      focusKey = mover;
    };
    cleanup();
    const view = renderWithProviders(
      <Cells>
        <MoverProbe onMover={onMover} />
      </Cells>,
    );
    act(() => {
      focusKey('c');
    });
    expect(document.activeElement).toBe(cell(2));
    expect(focusOf('c')).toBe('self');

    // A key whose cell is not drawn yet waits for it, and is focused once it is.
    act(() => {
      focusKey('d');
    });
    expect(document.activeElement).toBe(cell(2));
    view.rerender(
      <Cells keys={['a', 'b', 'c', 'd']}>
        <MoverProbe onMover={onMover} />
      </Cells>,
    );
    expect(document.activeElement).toBe(cell(3));
    expect(focusOf('d')).toBe('self');
  });

  it('J and K move focus from the first item in view, and stop at the ends', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    draw(clipList({ keyboardItems: true }));
    const cells = screen.getAllByTestId('probe.list-cell');
    expect(cells).toHaveLength(CLIPS.length);
    see([C, D], CLIPS);

    pressKey('j');
    expect(flash.scrollToIndex).toHaveBeenLastCalledWith({
      index: 2,
      animated: false,
      viewPosition: 0,
    });
    expect(document.activeElement).toBe(cells[2]);
    pressKey('J');
    expect(document.activeElement).toBe(cells[3]);
    // The last loaded item: J does nothing.
    flash.scrollToIndex.mockClear();
    pressKey('j');
    expect(flash.scrollToIndex).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cells[3]);

    for (const expected of [2, 1, 0]) {
      pressKey('k');
      expect(document.activeElement).toBe(cells[expected]);
    }
    // The first item: K does nothing.
    flash.scrollToIndex.mockClear();
    pressKey('k');
    expect(flash.scrollToIndex).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cells[0]);
  });

  it('the item with the focus is put at the top again as the next page arrives', async () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    flash.offset = 0;
    const top = (index: number): unknown => ({ index, animated: false, viewPosition: 0 });
    const page = (items: readonly Clip[]): JSX.Element => clipList({ keyboardItems: true, items });
    const settle = async (): Promise<void> => {
      await act(async () => {
        await Promise.resolve();
      });
    };
    const list = renderWithProviders(page([A, B]));
    see([B], [A, B]);
    pressKey('j');
    expect(flash.scrollToIndex.mock.calls).toEqual([[top(1)]]);
    // The list ends under it, so the jump stops short.
    flash.offset = 100;
    await settle();

    // A longer list puts it at the top; the same list again does nothing.
    list.rerender(page([A, B, C]));
    expect(flash.scrollToIndex.mock.calls).toEqual([[top(1)], [top(1)]]);
    list.rerender(page([A, B, C]));
    expect(flash.scrollToIndex).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(screen.getAllByTestId('probe.list-cell')[1]);

    // The person has scrolled since, and be it by one press of an arrow key: the list stays where
    // they are.
    await settle();
    flash.offset = 140;
    list.rerender(page([A, B, C, D]));
    expect(flash.scrollToIndex).toHaveBeenCalledTimes(2);
  });

  it('the cell draws the ring only for its own focus', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(<Cells />, { theme });
      const target = cell(1);
      expect(target.style.outlineStyle, theme).toBe('');
      act(() => {
        target.focus();
      });
      // The ring of every control, with the corners of a card in a list.
      expect(target.style.outlineStyle, theme).toBe('solid');
      expect(target.style.outlineWidth, theme).toBe(`${String(rule.focus)}px`);
      expect(target.style.outlineColor, theme).toBe(written(color[theme].focusRing));
      expect(target.style.outlineOffset, theme).toBe(`${String(rule.focusGap)}px`);
      expect(target.style.borderTopLeftRadius, theme).toBe(`${String(radius.row)}px`);
      expect(target.style.borderBottomRightRadius, theme).toBe(`${String(radius.row)}px`);
      // Nothing else about the cell changes, and no other cell is ringed.
      expect(target.style.backgroundColor, theme).toBe('');
      expect(target.style.paddingTop, theme).toBe('');
      expect(cell(0).style.outlineStyle, theme).toBe('');
      expect(cell(2).style.outlineStyle, theme).toBe('');
      // Focus on a control inside the cell is that control's to show.
      act(() => {
        screen.getByTestId('probe.inner-b').focus();
      });
      expect(focusOf('b'), theme).toBe('within');
      expect(target.style.outlineStyle, theme).toBe('');
      act(() => {
        screen.getByTestId('probe.inner-b').blur();
      });
      expect(target.style.outlineStyle, theme).toBe('');
    }
    // A list that answers no key still shows where the focus is.
    draw(<Cells active={false} />);
    act(() => {
      cell(0).focus();
    });
    expect(focusOf('a')).toBe('null');
    expect(cell(0).style.outlineStyle).toBe('solid');
    expect(cell(1).style.outlineStyle).toBe('');
  });

  it('an inactive list keeps its cells and answers no key', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    draw(clipList({ keyboardItems: true, keyboardActive: false }));
    expect(screen.getAllByTestId('probe.list-cell')).toHaveLength(CLIPS.length);
    pressKey('j');
    expect(flash.scrollToIndex).not.toHaveBeenCalled();
  });

  it('without keyboardItems nothing wraps', () => {
    setViewport(...COMPACT);
    flash.standIn = true;
    const root = draw(clipList());
    expect(root.querySelectorAll('[data-testid$="-cell"]')).toHaveLength(0);
    expect(screen.getAllByTestId(/^probe\.playing-/)).toHaveLength(CLIPS.length);
    pressKey('j');
    expect(flash.scrollToIndex).not.toHaveBeenCalled();
  });
});
