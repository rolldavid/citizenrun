import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

/** From medium up the hero is a block of the page, a step under the window's top edge. */
export const PAGE_TOP = space.x6;

/**
 * How far over the hero's edge the action card's rail starts: the card stands `PAGE_TOP` under its
 * rail, and rides over the edge as the first facts do.
 */
const RAIL_RISE = PAGE_TOP + size.heroOverlap;

/** The rail takes no height, so the card on it lies beside the columns; it takes no press itself. */
const RAIL: ViewStyle = { height: 0, pointerEvents: 'box-none' };

export type OfficeFrame = {
  /** True where the action card stands beside the page. */
  wide: boolean;
  /** The room at each side of the content that the bar of actions runs over; 0 on a phone. */
  spare: number;
  /** The scroll area, and its content: the area runs past the frame's gutters. */
  area: ViewStyle;
  inside: ViewStyle;
  /** The hero's box. */
  hero: ViewStyle;
  /** The box of the action card's rail, and the card's place on it. */
  rail: ViewStyle;
  card: ViewStyle;
  /** The box of every block after the hero, and how wide those blocks are. */
  columns: ViewStyle;
  columnsWidth: number;
};

/**
 * Where the parts of the office page stand, for the page and for its loading blocks alike, so
 * nothing moves when the office arrives. On a phone the hero reaches both edges. On a tablet it is a
 * block a gutter wider than the content. On a wide window the page is one centered block, with the
 * content at its left and the action card at its right, over the hero's edge.
 */
export function useOfficeFrame(): OfficeFrame {
  const layout = useBreakpoint();
  const { gutter, showsRightColumn: wide } = layout;
  const compact = layout.breakpoint === 'compact';
  const spare =
    compact || wide ? 0 : Math.max(0, (layout.mainWidth - (size.officeContent + gutter * 2)) / 2);
  const reach = Math.max(gutter, spare);
  const beside = size.actionCard + size.columnGap;
  const block: ViewStyle = {
    width: '100%',
    alignSelf: 'center',
    maxWidth: size.pageBlock + 2 * gutter,
  };
  return {
    wide,
    spare,
    area: { marginHorizontal: -reach },
    inside: {
      paddingHorizontal: wide ? 0 : reach,
      ...(compact ? {} : { paddingTop: PAGE_TOP }),
    },
    hero: wide ? { ...block, marginBottom: -RAIL_RISE } : { marginHorizontal: -gutter },
    rail: { ...block, ...RAIL },
    card: { position: 'absolute', top: PAGE_TOP, right: gutter, width: size.actionCard },
    columns: wide
      ? {
          ...block,
          marginTop: RAIL_RISE,
          paddingLeft: gutter,
          paddingRight: gutter + beside,
        }
      : {},
    columnsWidth: wide
      ? Math.min(layout.mainWidth - 2 * gutter, size.pageBlock) - beside
      : layout.mainWidth - 2 * reach,
  };
}
