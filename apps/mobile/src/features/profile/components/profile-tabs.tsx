import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

const ROW: ViewStyle = { paddingVertical: space.x3 };
const IN_THE_MIDDLE: ViewStyle = { alignItems: 'center' };
const AT_THE_EDGE: ViewStyle = { alignItems: 'flex-start' };
// The tabs keep their own width up to the row's, and scroll sideways past it.
const TABS: ViewStyle = { maxWidth: '100%' };

/**
 * The tabs of a profile, over what they change: in the middle of a phone's page, and from medium up
 * at the edge the photo over them and the list under them start from.
 */
export function ProfileTabsRow({ children }: { children: ReactNode }): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={[ROW, compact ? IN_THE_MIDDLE : AT_THE_EDGE]}>
      <View style={TABS}>{children}</View>
    </View>
  );
}
