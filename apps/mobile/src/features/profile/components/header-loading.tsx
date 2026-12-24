import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { radius, size, space } from '@/ui/tokens';

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
export const QUIET_BLOCK = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
// The steps C-ProfileHeader keeps round its words from medium up.
const WIDE: ViewStyle = {
  paddingTop: space.x2,
  paddingHorizontal: space.x4,
  paddingBottom: space.x6,
};
const LINES: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * The top of a profile while it loads: a round block where the photo will stand, at its size, and
 * three bars where the words will.
 */
export function HeaderLoading({ avatar }: { avatar: 'profile' | 'candidate' }): JSX.Element {
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  const side = size.avatar[avatar][compact ? 'compact' : 'wide'];
  const photo: ViewStyle = {
    width: side,
    height: side,
    borderRadius: radius.full,
    overflow: 'hidden',
  };
  // Beside the photo of an account the words start where they will stand.
  const wide: ViewStyle | null = compact || avatar === 'candidate' ? null : WIDE;
  const gap = compact
    ? space.x4
    : wide === null
      ? space.x6
      : layout.breakpoint === 'expanded'
        ? space.x12 + space.x4
        : space.x8;
  return (
    <View style={[ROW, { gap }, wide]}>
      <View style={photo}>
        <Skeleton shape="block" width={side} height={side} />
      </View>
      <View {...QUIET_BLOCK} style={LINES}>
        <Skeleton shape="line" lines={3} />
      </View>
    </View>
  );
}
