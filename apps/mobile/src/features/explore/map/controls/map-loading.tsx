// MAP-states: the loading ground, the map's own land with a well over it on the skeleton's pulse
// (MO-loading). It fades out over the map once the map is there.
import type { JSX } from 'react';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePresence } from '@/ui/components/dialog';
import { motion, useFade, usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';

export type MapLoadingProps = {
  /** False while offline or after a failure: the well layer without the pulse. */
  pulsing: boolean;
  /** False once the map is drawn: the ground fades out and is gone. Default true. */
  shown?: boolean;
};

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const FADE_MS = motion.duration.levelCrossfade;

export function MapLoading({ pulsing, shown = true }: MapLoadingProps): JSX.Element | null {
  const theme = useTheme();
  const pulse = usePulse(pulsing && shown);
  // It stands from its first frame: only its leaving is seen.
  const presence = usePresence(shown, FADE_MS, true);
  const fade = useFade(shown, FADE_MS);
  if (!presence.mounted) return null;
  return (
    <Animated.View
      testID={shown ? 'explore.map-loading' : 'explore.map-loading-leaving'}
      pointerEvents="none"
      style={[COVER, { backgroundColor: theme.color.bg }, fade]}
    >
      <Animated.View style={[COVER, { backgroundColor: theme.color.well }, pulse]} />
    </Animated.View>
  );
}
