import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DrawnWidthContext, useDrawnWidth } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { rule } from '@/ui/tokens';

import { useMessagePanes } from './use-message-panes';

const ROW: ViewStyle = { flex: 1, minHeight: 0, flexDirection: 'row' };
const REST: ViewStyle = { flex: 1, minWidth: 0, minHeight: 0 };

/**
 * The two panes of Messages: the list of conversations at the left, where there is one, and the
 * open screen in the rest, with a hairline between them. The tree is the same with a list and
 * without, so the screen at the right is never drawn anew when the window crosses a breakpoint, and
 * the heading of a list that comes in with the width leaves the focus where it is. The list pane is no screen of its own, so the page keeps one main landmark, the one of the screen at
 * the right.
 */
export function MessagesSplitView({
  list,
  children,
}: {
  list: ReactNode | null;
  children: ReactNode;
}): JSX.Element {
  const theme = useTheme();
  const panes = useMessagePanes();
  const drawnWidth = useDrawnWidth();
  return (
    <DrawnWidthContext.Provider value={drawnWidth}>
      <View style={ROW}>
        {list === null || panes === null ? null : (
          <View
            // The list keeps its width; the pane beside it takes the rest.
            style={{
              width: panes.list,
              minHeight: 0,
              borderRightWidth: rule.hairline,
              borderRightColor: theme.color.ruleSoft,
            }}
            testID="messages.list-pane"
          >
            {list}
          </View>
        )}
        <View style={REST}>{children}</View>
      </View>
    </DrawnWidthContext.Provider>
  );
}
