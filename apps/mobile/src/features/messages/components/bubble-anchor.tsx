import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size } from '@/ui/tokens';

/** By message, the box at each drawn bubble's side that its menu stands by. */
export type BubbleRefs = Map<string, RefObject<HostInstance | null>>;

// Where a message's menu opens from: a box at the message's own side, as high as its row. A menu
// lines its end edge up with its box's. A received message's box is as wide as a menu, so its menu
// starts at the message's own edge and stays in the thread, off the list beside it.
const MENU_ANCHOR: ViewStyle = { position: 'absolute', top: 0, bottom: 0 };
const OWN_ANCHOR: ViewStyle = { width: size.target };
const RECEIVED_ANCHOR: ViewStyle = { width: size.popoverMin };

/** The box a message's menu stands by, drawn inside the message's own row. */
export function BubbleAnchor({
  id,
  own,
  refs,
}: {
  id: string;
  own: boolean;
  refs: BubbleRefs;
}): JSX.Element {
  const { gutter } = useBreakpoint();
  return (
    <View
      ref={(node) => {
        // One holder a message, kept while the thread is open: a menu that stands by it keeps the
        // same one however often the cell is drawn.
        const held = refs.get(id);
        if (held === undefined) refs.set(id, { current: node });
        else held.current = node;
      }}
      collapsable={false}
      pointerEvents="none"
      testID="messages.bubble-anchor"
      style={[
        MENU_ANCHOR,
        own ? [OWN_ANCHOR, { right: gutter }] : [RECEIVED_ANCHOR, { left: gutter }],
      ]}
    />
  );
}
