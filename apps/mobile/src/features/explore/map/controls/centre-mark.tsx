// MAP-input: the point Enter would press, shown while the map has keyboard focus (PC7B-32).
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { useElevation } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size } from '@/ui/tokens';

const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const MARK: ViewStyle = {
  width: size.icon.standard,
  height: size.icon.standard,
  borderRadius: radius.small,
  alignItems: 'center',
  justifyContent: 'center',
};

export function CentreMark(): JSX.Element {
  const theme = useTheme();
  const lift = useElevation('raised');
  return (
    <View style={COVER} pointerEvents="none">
      <View
        testID="explore.map-centre"
        style={[MARK, { backgroundColor: theme.color.surface }, lift]}
      >
        <Icon name="plus" size="small" tone="primary" />
      </View>
    </View>
  );
}
