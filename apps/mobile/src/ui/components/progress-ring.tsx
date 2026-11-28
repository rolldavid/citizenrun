import { useEffect, useId, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { Circle, Defs, LinearGradient, Stop, Svg } from 'react-native-svg';

import { useArcProps, useFill, useOncePerItem, useReducedMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { size } from '@/ui/tokens';

import { gradientLineOf } from './gradient-fill';
import { Text } from './text';

export type ProgressRingProps = {
  value: number;
  max: number;
  /** "2 of 5" over "steps done"; null leaves the ring's middle empty. */
  centre: { figure: string; words: string } | null;
  /** The side of the ring's box; default `size.ring.feature`. */
  size?: number;
  /** Lets the arc draw once, the first time this item is seen. */
  itemKey?: string;
  accessibilityLabel: string;
  testID?: string;
};

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const CENTER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
};

/** The quarter turn that stands the start of a circle's stroke at twelve o'clock. */
const TO_TWELVE = -90;

/** The share of `max` that `value` is, from 0 to 1; nothing of a `max` that is not above 0. */
export function ringShareOf(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) {
    return 0;
  }
  return Math.min(value / max, 1);
}

type RingArcProps = {
  /** 0 to 1 of the circle. */
  share: number;
  side: number;
  itemKey: string | undefined;
  children?: ReactNode;
};

/**
 * The ring both C-ProgressRing and C-DeadlineRing draw: a whole circle of the track color and one
 * arc of the ring gradient with round ends, from twelve o'clock clockwise, with whatever stands in
 * its middle. The arc draws once per item (MO-ring-fill) and under reduced motion stands at its
 * value. The drawing says nothing to a screen reader: the element that holds it does.
 */
export function RingArc({ share, side, itemKey, children }: RingArcProps): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const id = `ring-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const { shouldPlay, markPlayed } = useOncePerItem('ring', share > 0 ? itemKey : undefined);
  // Whether the arc draws itself is settled when the ring is first drawn.
  const [plays] = useState(shouldPlay);
  useEffect(() => {
    if (plays) markPlayed();
  }, [plays, markPlayed]);

  const stroke = size.ring.strokeShare * side;
  const middle = side / 2;
  const reach = (side - stroke) / 2;
  const around = 2 * Math.PI * reach;
  const fill = useFill(plays, share, 'ring');
  const moving = useArcProps(fill, around);

  // The arc is turned to start at twelve o'clock, and its gradient is turned back with it, so the
  // colors lie across the ring at the token's angle.
  const line = gradientLineOf(theme.gradient.ring, { width: side, height: side });
  const turned = {
    x1: side - line.y1,
    y1: line.x1,
    x2: side - line.y2,
    y2: line.x2,
  };
  const arc = {
    cx: middle,
    cy: middle,
    r: reach,
    fill: 'none',
    stroke: `url(#${id})`,
    strokeWidth: stroke,
    strokeLinecap: 'round',
    transform: `rotate(${String(TO_TWELVE)} ${String(middle)} ${String(middle)})`,
  } as const;

  return (
    <View style={{ width: side, height: side }}>
      <Svg width={side} height={side} viewBox={`0 0 ${String(side)} ${String(side)}`}>
        <Defs>
          <LinearGradient id={id} gradientUnits="userSpaceOnUse" {...turned}>
            {theme.gradient.ring.stops.map(([stopColor, offset]) => (
              <Stop key={offset} offset={offset} stopColor={stopColor} />
            ))}
          </LinearGradient>
        </Defs>
        <Circle
          cx={middle}
          cy={middle}
          r={reach}
          fill="none"
          stroke={theme.color.track}
          strokeWidth={stroke}
        />
        {share <= 0 ? null : plays && !reduced ? (
          <AnimatedCircle {...arc} animatedProps={moving} />
        ) : (
          <Circle {...arc} strokeDasharray={around} strokeDashoffset={around * (1 - share)} />
        )}
      </Svg>
      {children === undefined ? null : <View style={CENTER}>{children}</View>}
    </View>
  );
}

/**
 * C-ProgressRing: how far along something is, as a ring: the steps of a run plan that are done.
 * The figure in its middle is set at once and never counts. It is one element to a screen reader,
 * a progress bar with its name and value; the drawing and the words in it are hidden.
 */
export function ProgressRing({
  value,
  max,
  centre,
  size: side = size.ring.feature,
  itemKey,
  accessibilityLabel,
  testID,
}: ProgressRingProps): JSX.Element {
  return (
    <View
      style={{ width: side, height: side }}
      accessible={true}
      role="progressbar"
      aria-label={accessibilityLabel}
      accessibilityValue={{ min: 0, max, now: value }}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      testID={testID}
    >
      <View
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        <RingArc share={ringShareOf(value, max)} side={side} itemKey={itemKey}>
          {centre === null ? undefined : (
            <>
              <Text role="numeralTitle" tabular align="center" numberOfLines={1}>
                {centre.figure}
              </Text>
              <Text role="caption" tone="secondary" align="center" numberOfLines={1}>
                {centre.words}
              </Text>
            </>
          )}
        </RingArc>
      </View>
    </View>
  );
}
