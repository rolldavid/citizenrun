import { useId } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';

export type EdgeFadeProps = {
  /** The end of the row it stands at: nothing at its inner side, the ground at the row's edge. */
  side: 'before' | 'after';
  /** The color the row stands on, from the theme. */
  ground: string;
  /** Where along the fade the ground is reached, from 0 to 1. Default 1: at the row's edge. */
  solidFrom?: number;
  /** Its place over the row. */
  style: ViewStyle;
  testID?: string;
};

/**
 * The sign that a row goes on past its edge: what is there fades into the ground. It takes no press
 * and no reader comes to it.
 */
export function EdgeFade({
  side,
  ground,
  solidFrom = 1,
  style,
  testID,
}: EdgeFadeProps): JSX.Element {
  const id = `edge-fade-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const after = side === 'after';
  return (
    <View
      style={style}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      {...(testID === undefined ? {} : { testID })}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1={after ? '0' : '1'} y1="0" x2={after ? '1' : '0'} y2="0">
            <Stop offset="0" stopColor={ground} stopOpacity={0} />
            <Stop offset={solidFrom} stopColor={ground} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
