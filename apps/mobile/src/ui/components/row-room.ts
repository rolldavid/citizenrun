import type { ViewStyle } from 'react-native';

import { rule, space } from '@/ui/tokens';

/** How far the fill of a row whose words stand on its column's edge reaches past them. */
export const ROW_OUTSET = space.x2;

const RING_ROOM = rule.focus + rule.focusGap;
const SIDE_ROOM = ROW_OUTSET + RING_ROOM;

/**
 * The room a scroll area keeps round rows and controls. It cuts what leaves it, so the area reaches
 * past its content by a focus ring, and at the sides by a row's fill as well, and the content keeps
 * its place: `area` goes on the scroll area, `content` on what it holds.
 */
export const ROW_ROOM = {
  area: { marginHorizontal: -SIDE_ROOM, marginVertical: -RING_ROOM },
  content: { paddingHorizontal: SIDE_ROOM, paddingVertical: RING_ROOM },
} as const satisfies Record<string, ViewStyle>;
