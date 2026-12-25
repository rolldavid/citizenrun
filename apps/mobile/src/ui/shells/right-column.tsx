import type { JSX, ReactNode } from 'react';
import { ScrollView } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

export type RightColumnProps = {
  /** The modules, in order. */
  children: ReactNode;
};

/** The room a card's shadow and a focus ring take beside a module, inside the area that scrolls. */
const ROOM = space.x6;
// The scroller reaches past the column by that room at each side, so a module, which is as wide as
// the column, keeps its place and nothing cuts its shadow.
const COLUMN: ViewStyle = {
  flexGrow: 0,
  width: size.rightColumn + 2 * ROOM,
  marginLeft: size.columnGap - ROOM,
  marginRight: -ROOM,
};
const MODULES: ViewStyle = {
  paddingTop: space.x6,
  paddingBottom: space.x6,
  paddingHorizontal: ROOM,
  gap: space.x6,
};

/**
 * C-RightColumn: the right column of the expanded shell: a featured card and row cards under
 * section heads, with no divider between its modules. It stays in place while the feed column
 * scrolls, and scrolls by itself when it is taller than the window. It never decides whether it
 * shows: the screen's frame does.
 */
export function RightColumn({ children }: RightColumnProps): JSX.Element {
  return (
    <ScrollView style={COLUMN} contentContainerStyle={MODULES} showsVerticalScrollIndicator={false}>
      {children}
    </ScrollView>
  );
}
