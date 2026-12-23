import type { JSX, ReactNode } from 'react';
import { ScrollView } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

export type RightColumnProps = {
  /** The modules, in order. */
  children: ReactNode;
};

const COLUMN: ViewStyle = { flexGrow: 0, width: size.rightColumn, marginLeft: size.columnGap };
// Room under the last module, so its card's shadow is not cut by the scroller. A module is as
// wide as the column, so there is none at the sides.
const MODULES: ViewStyle = { paddingTop: space.x6, paddingBottom: space.x6, gap: space.x6 };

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
