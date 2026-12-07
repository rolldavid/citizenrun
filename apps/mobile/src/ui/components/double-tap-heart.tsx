import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { Path, Svg } from 'react-native-svg';

import { heartFilledPath } from '@/ui/icons/heart-filled';
import { useDoubleTapHeart } from '@/ui/motion';
import { fixed, rule, size } from '@/ui/tokens';

/** The side of the grid the heart is drawn on, in its own units. */
const GRID = 24;

// Over the whole box, with the heart at its middle, and never in the way of a press.
const LAYER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
};
const HEART: ViewStyle = { width: size.doubleTapHeart, height: size.doubleTapHeart };

/**
 * The large heart a double tap stamps at the middle of a media box (MO-like): white with an ink
 * keyline, so it shows on any photo. It is drawn only while it plays, takes no press and reaches no
 * screen reader. It is the only shape that ever crosses a photo.
 */
export function DoubleTapHeart({ playKey }: { playKey: number | null }): JSX.Element | null {
  const { style, visible } = useDoubleTapHeart(playKey);
  if (!visible) {
    return null;
  }
  return (
    <View
      style={LAYER}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[HEART, style]}>
        <Svg
          width={size.doubleTapHeart}
          height={size.doubleTapHeart}
          viewBox={`0 0 ${String(GRID)} ${String(GRID)}`}
        >
          <Path
            d={heartFilledPath}
            fill={fixed.doubleTapHeartFill}
            stroke={fixed.doubleTapHeartKeyline}
            // The keyline's width on the screen, in the grid's units.
            strokeWidth={(rule.heartKeyline * GRID) / size.doubleTapHeart}
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>
    </View>
  );
}
