// MAP-states: the loading layer, a flat well over the whole map on the skeleton's pulse (MO-loading).
import type { JSX } from 'react';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';

export type MapLoadingProps = {
  /** False while offline or after a failure: the well layer without the pulse. */
  pulsing: boolean;
};

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

export function MapLoading({ pulsing }: MapLoadingProps): JSX.Element {
  const theme = useTheme();
  const pulse = usePulse(pulsing);
  return (
    <Animated.View
      testID="explore.map-loading"
      pointerEvents="none"
      style={[COVER, { backgroundColor: theme.color.well }, pulse]}
    />
  );
}
