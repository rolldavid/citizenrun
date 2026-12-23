import type { ViewStyle } from 'react-native';
import { useAnimatedStyle } from 'react-native-reanimated';
import { isWorkletFunction } from 'react-native-worklets';

import type { AnimatedStyle } from '@/ui/motion';

/** useAnimatedStyle, given its dependency array only where the library reads it (D-838). */
export function useDrawn(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}
