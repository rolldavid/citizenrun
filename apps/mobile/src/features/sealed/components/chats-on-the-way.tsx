import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

/** As many rows as the list's own loading has. */
const WAITING = [0, 1, 2, 3, 4, 5] as const;

/** The discussions stand right under it. */
const ROWS: ViewStyle = { gap: space.x2, marginBottom: space.x4 };

/** Out of a screen reader's way: every loading row after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The list's own loading rows, in the place where the private chats are about to stand. */
export function ChatsOnTheWay(): JSX.Element {
  return (
    <View style={ROWS} testID="unlock.opening">
      {WAITING.map((row) => (
        <View key={row} {...(row === 0 ? {} : QUIET)}>
          <Skeleton shape="row" />
        </View>
      ))}
    </View>
  );
}
