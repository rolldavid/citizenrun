import { useId, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';

import { useTheme } from '@/ui/theme';
import type { LinearGradientToken } from '@/ui/tokens';

/** The gradients that fill a small shape and hold still: every one but the two gradient surfaces. */
export type GradientFillName = 'avatar' | 'meter' | 'progressCard' | 'wash';

type Box = { width: number; height: number };

/** The degrees of half a turn: an angle in degrees to one in radians. */
const HALF_TURN = 180;

const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  pointerEvents: 'none',
};

/** The two ends of a linear gradient across a box, as the web draws one at the token's angle. */
export function gradientLineOf(
  token: LinearGradientToken,
  box: Box,
): { x1: number; y1: number; x2: number; y2: number } {
  const turn = (token.angle * Math.PI) / HALF_TURN;
  const alongX = Math.sin(turn);
  const alongY = -Math.cos(turn);
  const half = (Math.abs(box.width * alongX) + Math.abs(box.height * alongY)) / 2;
  const middleX = box.width / 2;
  const middleY = box.height / 2;
  return {
    x1: middleX - alongX * half,
    y1: middleY - alongY * half,
    x2: middleX + alongX * half,
    y2: middleY + alongY * half,
  };
}

/**
 * Paints one of the still gradients across the box that holds it, named by its token: an avatar's
 * disc, a meter's fill, the ground of a progress card or of a wash tile. It covers its parent, which
 * cuts it to its own corners, takes no press and is hidden from a screen reader. Until the box has
 * been measured it is the gradient's first color, flat. Internal to the design system.
 */
export function GradientFill({ gradient }: { gradient: GradientFillName }): JSX.Element {
  const theme = useTheme();
  const token = theme.gradient[gradient];
  const id = `fill-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const [box, setBox] = useState<Box | null>(null);
  return (
    <View
      // Flat in the first color until it is measured. Then the last color lies under the drawing:
      // a phone rounds the drawing down to whole pixels, and the sliver left at the far edges is
      // where the gradient ends.
      style={[
        COVER,
        { backgroundColor: token.stops[box === null ? 0 : token.stops.length - 1]?.[0] },
      ]}
      onLayout={(event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0 && (box?.width !== width || box.height !== height)) {
          setBox({ width, height });
        }
      }}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {box === null ? null : (
        <Svg width={box.width} height={box.height}>
          <Defs>
            <LinearGradient id={id} gradientUnits="userSpaceOnUse" {...gradientLineOf(token, box)}>
              {token.stops.map(([stopColor, offset]) => (
                <Stop key={offset} offset={offset} stopColor={stopColor} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width={box.width} height={box.height} fill={`url(#${id})`} />
        </Svg>
      )}
    </View>
  );
}
