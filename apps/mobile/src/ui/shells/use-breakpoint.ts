import { assertNever } from '@citizenrun/shared';
import { createContext, createElement, useContext, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';

import { breakpoints, gutter, size, space, textScale, windowFrom } from '@/ui/tokens';

export type Breakpoint = 'compact' | 'medium' | 'expanded';

export type Layout = {
  breakpoint: Breakpoint;
  /** Window width in points. */
  width: number;
  /** Window height in points. */
  height: number;
  /** The height a screen has: the window's less the announcement bar while that shows. */
  freeHeight: number;
  /** The system font scale; 1 on the web. */
  fontScale: number;
  /** width < gutter.narrowBelow */
  isNarrow: boolean;
  /** isNarrow && fontScale >= textScale.tightFrom */
  isTight: boolean;
  /** gutter.narrow when isNarrow, else gutter.regular. */
  gutter: number;
  /** The width right of the rail: the window less its side insets at compact, the window less the
   *  icon rail at medium, and the window less the labeled rail at expanded. */
  mainWidth: number;
  /** The feed column: as wide as `mainWidth` at compact, and size.feedColumnWide at most from medium
   *  up: at expanded, what the right column leaves while it stands beside. */
  feedColumnWidth: number;
  /** The width of a 4:5 canvas in the feed column, which is the width a feed card has: at compact
   *  inset space.feedGap from each safe edge, the feed column's width from medium up. */
  canvasWidth: number;
  /** Expanded only. */
  showsRightColumn: boolean;
  /** Whether the feed has the right column beside it: at expanded, while what that leaves the feed
   *  column is size.feedCardMin or more. */
  showsFeedAside: boolean;
  /** How many tiles stand in a row of a wide grid: 2, 3 from windowFrom.three, 4 from windowFrom.four. */
  gridColumns: 2 | 3 | 4;
  /** The width of Explore's results column beside the map, for `gridColumns` tiles. */
  resultsWidth: number;
};

/** The left and right safe-area insets: what the system keeps at the sides of the window. */
export type SideInsets = { left: number; right: number };

/** The shared box of a canvas and of a post's media: four wide by five high. */
const BOX_RATIO = 4 / 5;

const NO_SIDE_INSETS: SideInsets = { left: 0, right: 0 };

const TopBarHeightContext = createContext(0);
const SideInsetsContext = createContext<SideInsets>(NO_SIDE_INSETS);

/** Pure. Compact below breakpoints.medium, medium below breakpoints.expanded, expanded from there up. */
export function breakpointFor(width: number): Breakpoint {
  if (width < breakpoints.medium) return 'compact';
  if (width < breakpoints.expanded) return 'medium';
  return 'expanded';
}

function columnsFor(
  breakpoint: Breakpoint,
  width: number,
  sideInsets: SideInsets,
): Pick<Layout, 'mainWidth' | 'feedColumnWidth' | 'canvasWidth' | 'showsFeedAside'> {
  switch (breakpoint) {
    case 'compact': {
      // The column reaches the safe edges, not the glass under a side inset, and a feed card stands
      // the feed gap inside each of them: the canvas is as wide as its card.
      const safeWidth = Math.max(0, width - sideInsets.left - sideInsets.right);
      const canvasWidth = Math.max(0, safeWidth - 2 * space.feedGap);
      return {
        mainWidth: safeWidth,
        feedColumnWidth: safeWidth,
        canvasWidth,
        showsFeedAside: false,
      };
    }
    case 'medium': {
      const mainWidth = width - size.railIcon;
      const feedColumnWidth = Math.min(size.feedColumnWide, mainWidth);
      return { mainWidth, feedColumnWidth, canvasWidth: feedColumnWidth, showsFeedAside: false };
    }
    case 'expanded': {
      const mainWidth = width - size.rail;
      // The feed column, the column gap and the right column are one block, in the middle of what is
      // right of the rail, with a gutter or more at each side.
      const besideAside = mainWidth - (gutter.regular * 2 + size.columnGap + size.rightColumn);
      // The right column leaves before a card is narrower than a card may be with a feed gap to
      // spare; the feed column then stands alone in the middle.
      const showsFeedAside = besideAside >= size.feedCardMin + space.feedGap;
      const feedColumnWidth = Math.min(
        size.feedColumnWide,
        showsFeedAside ? besideAside : mainWidth,
      );
      // A card is as wide as its column, whatever the window's height: the page scrolls.
      return { mainWidth, feedColumnWidth, canvasWidth: feedColumnWidth, showsFeedAside };
    }
    default:
      return assertNever(breakpoint);
  }
}

/** Pure. How many tiles stand in a row of a wide grid, by the window's width. */
export function gridColumnsFor(width: number): 2 | 3 | 4 {
  if (width >= windowFrom.four) return 4;
  return width >= windowFrom.three ? 3 : 2;
}

const RESULTS_WIDTH = {
  2: size.exploreResults.two,
  3: size.exploreResults.three,
  4: size.exploreResults.four,
} as const;

/** Pure; the whole of the hook's arithmetic, so it can be tested without rendering. */
export function layoutFor(input: {
  width: number;
  height: number;
  fontScale: number;
  topBarHeight: number;
  /** Default none. */
  sideInsets?: SideInsets;
}): Layout {
  const { width, height, fontScale, topBarHeight, sideInsets = NO_SIDE_INSETS } = input;
  const breakpoint = breakpointFor(width);
  const isNarrow = width < gutter.narrowBelow;
  const gridColumns = gridColumnsFor(width);
  return {
    breakpoint,
    width,
    height,
    freeHeight: Math.max(0, height - topBarHeight),
    fontScale,
    isNarrow,
    isTight: isNarrow && fontScale >= textScale.tightFrom,
    gutter: isNarrow ? gutter.narrow : gutter.regular,
    ...columnsFor(breakpoint, width, sideInsets),
    showsRightColumn: breakpoint === 'expanded',
    gridColumns,
    resultsWidth: RESULTS_WIDTH[gridColumns],
  };
}

/**
 * Pure. How wide a post's media stands in a card `width` wide: the card's width less its inset, and
 * from medium up no wider than leaves the whole card down to its row of actions in the window. The
 * card keeps its width whatever the window's height; the picture alone is narrower, in its middle,
 * and never under the narrowest a feed card is.
 */
export function cardMediaWidth(layout: Layout, width: number, ratio: number = BOX_RATIO): number {
  const inside = width - 2 * space.x2;
  if (layout.breakpoint === 'compact') return inside;
  const room = layout.freeHeight - (space.x6 + size.cardHeaderMin + size.actionRow + space.feedGap);
  return Math.min(inside, Math.max(size.feedCardMin, Math.floor(room * ratio)));
}

/**
 * Pure. The widest a 4:5 box may be to stand whole in `room` points of height: a canvas of the
 * feed column at most, and never under the narrowest a canvas is drawn at. For a box that must
 * stay inside a dialog or a window; a feed card never asks, because the feed scrolls.
 */
export function canvasWidthWithin(layout: Layout, room: number): number {
  return Math.max(size.canvasMinCell, Math.min(layout.canvasWidth, Math.floor(room * BOX_RATIO)));
}

/**
 * The window's layout (DS-breakpoint). The only call of useWindowDimensions in the app. It reads no
 * inset itself: the side insets are those of the nearest `SideInsetsProvider`, and none without one.
 */
export function useBreakpoint(): Layout {
  const { width, height, fontScale } = useWindowDimensions();
  const topBarHeight = useContext(TopBarHeightContext);
  const sideInsets = useContext(SideInsetsContext);
  return useMemo(
    () => layoutFor({ width, height, fontScale, topBarHeight, sideInsets }),
    [width, height, fontScale, topBarHeight, sideInsets],
  );
}

/** The channel for topBarHeight: useBreakpoint() reads the nearest provider's height, and 0 when there is none. */
export function TopBarHeightProvider(props: { height: number; children: ReactNode }): JSX.Element {
  return createElement(TopBarHeightContext.Provider, { value: props.height }, props.children);
}

/**
 * The channel for the side insets: C-Screen, which reads them, gives them to every `useBreakpoint()`
 * under it, so a full-bleed child is as wide as the safe area.
 */
export function SideInsetsProvider(props: {
  left: number;
  right: number;
  children: ReactNode;
}): JSX.Element {
  const { left, right, children } = props;
  const value = useMemo<SideInsets>(() => ({ left, right }), [left, right]);
  return createElement(SideInsetsContext.Provider, { value }, children);
}
