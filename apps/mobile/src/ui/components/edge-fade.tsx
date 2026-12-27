import { useId } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';

export type EdgeFadeProps = {
  /**
   * The end of the row it stands at, or `below` for the foot of a column: nothing at its inner side,
   * the ground at the edge.
   */
  side: 'before' | 'after' | 'below';
  /** The color the row stands on, from the theme. */
  ground: string;
  /** Where along the fade the ground is reached, from 0 to 1. Default 1: at the row's edge. */
  solidFrom?: number;
  /** Its place over the row. */
  style: ViewStyle;
};

/**
 * The sign that a row or a column goes on past its edge: what is there fades into the ground. It
 * takes no press and no reader comes to it.
 */
export function EdgeFade({ side, ground, solidFrom = 1, style }: EdgeFadeProps): JSX.Element {
  const id = `edge-fade-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const line =
    side === 'below'
      ? { x1: '0', y1: '0', x2: '0', y2: '1' }
      : side === 'after'
        ? { x1: '0', y1: '0', x2: '1', y2: '0' }
        : { x1: '1', y1: '0', x2: '0', y2: '0' };
  return (
    <View
      style={style}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} {...line}>
            <Stop offset="0" stopColor={ground} stopOpacity={0} />
            <Stop offset={solidFrom} stopColor={ground} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
