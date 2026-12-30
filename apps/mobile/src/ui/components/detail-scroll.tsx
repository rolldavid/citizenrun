import type { JSX, ReactNode } from 'react';
import { ScrollView } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ROW_ROOM } from './row-room';

// A sheet no taller than its window: what it holds gives way and scrolls.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };

/** The words behind a row, on a C-Sheet: scrolled where they are longer than the window. Its rows and shadows keep their room at the edges. */
export function DetailScroll({ children }: { children: ReactNode }): JSX.Element {
  return (
    <ScrollView
      style={SCROLLER}
      contentContainerStyle={ROW_ROOM.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}
