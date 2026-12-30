import { useCallback, useState } from 'react';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';

import { heightOfHost } from '@/ui/host-height';
import { size, space } from '@/ui/tokens';

import { useBreakpoint } from './use-breakpoint';

/** From medium up the hero is a block of the page, a step under the window's top edge. */
export const PAGE_TOP = space.x6;

/** The rail takes no height, so the card on it lies beside the page; it takes no press itself. */
const RAIL: ViewStyle = { height: 0, pointerEvents: 'box-none' };
// The card waits until the hero's height says where the rail starts, out of the keyboard's way too.
const UNPLACED: ViewStyle = { display: 'none' };

export type HeroPageFrame = {
  /** True where the action card stands beside the page. */
  wide: boolean;
  /** The room at each side of the content that the bar of actions runs over; 0 on a phone. */
  spare: number;
  /** The scroll area, and its content: the area runs past the frame's gutters. */
  area: ViewStyle;
  inside: ViewStyle;
  /** The hero's box, which tells the frame how high it is drawn: before the first paint, and as it changes. */
  hero: ViewStyle;
  heroRef: (host: ViewInstance | null) => void;
  onHeroLayout: (event: LayoutChangeEvent) => void;
  /** The box of the action card's rail, and the card's place on it. */
  rail: ViewStyle;
  card: ViewStyle[];
  /** The box of every block after the hero, and how wide those blocks are. */
  columns: ViewStyle;
  columnsWidth: number;
};

/**
 * Where the parts of a page with a hero stand, an office's and a person's, for the page and for its
 * loading blocks alike, so nothing moves when what it is about arrives. On a phone the hero reaches both edges. On a tablet it is a
 * block a gutter wider than the content. On a wide window the page is one centered block: the hero
 * and the content under it at its left, and the action card at its right with its top on the hero's.
 * The rail follows the hero in the document, as it is read, and starts at the hero's own top.
 */
export function useHeroPage(): HeroPageFrame {
  const layout = useBreakpoint();
  const { gutter, showsRightColumn: wide } = layout;
  const compact = layout.breakpoint === 'compact';
  const [heroHeight, setHeroHeight] = useState<number | null>(null);
  // The card has its place in the first frame, so it does not go and come where the server's view drew
  // it already.
  const heroRef = useCallback((host: ViewInstance | null): void => {
    const height = heightOfHost(host);
    if (height !== null) setHeroHeight(height);
  }, []);
  const onHeroLayout = useCallback((event: LayoutChangeEvent): void => {
    setHeroHeight(event.nativeEvent.layout.height);
  }, []);
  const spare =
    compact || wide ? 0 : Math.max(0, (layout.mainWidth - (size.officeContent + gutter * 2)) / 2);
  const reach = Math.max(gutter, spare);
  const beside = size.actionCard + size.columnGap;
  const block: ViewStyle = {
    width: '100%',
    alignSelf: 'center',
    maxWidth: size.pageBlock + 2 * gutter,
  };
  const past = PAGE_TOP + (heroHeight ?? 0);
  return {
    wide,
    spare,
    area: { marginHorizontal: -reach },
    inside: {
      paddingHorizontal: wide ? 0 : reach,
      ...(compact ? {} : { paddingTop: PAGE_TOP }),
    },
    hero: wide
      ? {
          ...block,
          // As wide as the content under it and a gutter at each side of that.
          paddingRight: beside,
          marginBottom: heroHeight === null ? 0 : -past,
        }
      : { marginHorizontal: -gutter },
    heroRef,
    onHeroLayout,
    rail: { ...block, ...RAIL },
    card: [
      { position: 'absolute', top: PAGE_TOP, right: gutter, width: size.actionCard },
      ...(heroHeight === null ? [UNPLACED] : []),
    ],
    columns: wide
      ? {
          ...block,
          marginTop: heroHeight === null ? 0 : past,
          paddingLeft: gutter,
          paddingRight: gutter + beside,
        }
      : {},
    columnsWidth: wide
      ? Math.min(layout.mainWidth - 2 * gutter, size.pageBlock) - beside
      : layout.mainWidth - 2 * reach,
  };
}
