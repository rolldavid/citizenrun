import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size } from '@/ui/tokens';

const ROW: ViewStyle = { flex: 1, minHeight: 0, flexDirection: 'row' };
// The list of conversations keeps its width; the pane beside it takes the rest.
const LIST: ViewStyle = { width: size.messagesList, minHeight: 0 };
const REST: ViewStyle = { flex: 1, minWidth: 0, minHeight: 0 };

/**
 * The two panes of Messages: the list of conversations at the left, where there is one, and the
 * open screen in the rest. The tree is the same with a list and without, so the screen at the right
 * is never drawn anew when the window crosses a breakpoint. No line stands between the panes: the
 * list's own gutter and the screen's keep them a column gap apart. The list pane is no screen of
 * its own, so the page keeps one main landmark, the one of the screen at the right.
 */
export function MessagesSplitView({
  list,
  children,
}: {
  list: ReactNode | null;
  children: ReactNode;
}): JSX.Element {
  return (
    <View style={ROW}>
      {list === null ? null : (
        <View style={LIST} testID="messages.list-pane">
          {list}
        </View>
      )}
      <View style={REST}>{children}</View>
    </View>
  );
}
