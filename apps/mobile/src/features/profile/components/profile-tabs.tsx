import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

const ROW: ViewStyle = { alignItems: 'center', paddingVertical: space.x3 };
// The tabs keep their own width up to the row's, and scroll sideways past it.
const TABS: ViewStyle = { maxWidth: '100%' };

/** The tabs of a profile in the middle of the page, over what they change. */
export function CenteredTabs({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View style={ROW}>
      <View style={TABS}>{children}</View>
    </View>
  );
}
