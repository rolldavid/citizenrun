import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { rule, size } from '@/ui/tokens';

const EDGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: 0,
  width: rule.hairline,
};

/** The place of the side navigation while its code is on its way: as wide, and with its edge. */
export function RailRoom({ variant }: { variant: 'icons' | 'labeled' }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      testID="shell.rail-room"
      style={{
        width: variant === 'icons' ? size.railIcon : size.rail,
        backgroundColor: theme.color.bg,
      }}
    >
      <View style={[EDGE, { backgroundColor: theme.color.ruleSoft }]} pointerEvents="none" />
    </View>
  );
}
