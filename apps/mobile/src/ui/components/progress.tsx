import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useBarStyle, useFill, useOncePerItem } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { GradientFill } from './gradient-fill';

export type ProgressProps =
  | {
      kind: 'steps';
      total: number;
      done: number;
      /** The accessible name: "Step 4 of 5". */
      label: string;
    }
  | {
      kind: 'amount';
      value: number;
      max: number;
      /** The accessible name. */
      label: string;
      /** The amount bar of the current run-plan step: its fill is the accent. */
      current?: boolean;
      /** Lets the fill grow once, the first time this item is seen. */
      itemKey?: string;
    };

const STEPS: ViewStyle = { flexDirection: 'row', gap: space.x1 };
const BAR: ViewStyle = { flex: 1, height: size.progress, borderRadius: radius.full };
const TRACK: ViewStyle = { borderRadius: radius.full, overflow: 'hidden' };
const FILL: ViewStyle = { height: '100%', borderRadius: radius.full, overflow: 'hidden' };

/** The share of `max` that `value` is, from 0 to 1; nothing of a `max` that is not above 0. */
function shareOf(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) {
    return 0;
  }
  return Math.min(value / max, 1);
}

/** The places of the bars: one for each whole step. */
function placesOf(total: number): number[] {
  return Array.from({ length: Math.max(0, Math.floor(total)) }, (_, place) => place);
}

type AmountBarProps = {
  /** 0 to 1 of the track. */
  share: number;
  height: number;
  /** The meter gradient, or the accent for the current step of a run plan. */
  fill: 'meter' | 'accent';
  /** The once-per-item family the fill belongs to. */
  once: 'meters' | 'fill';
  itemKey: string | undefined;
};

/** The fill of a bar that grows from its left edge on first view. */
function GrowingFill({ style, children }: { style: ViewStyle[]; children: JSX.Element | null }) {
  const grown = useBarStyle(useFill(true, 1, 'meter'));
  return <Animated.View style={[...style, grown]}>{children}</Animated.View>;
}

/**
 * One round bar of the track color filled from the left to a share: the amount of C-Progress and
 * the bar of C-Meter. The fill is the meter gradient, or the accent. It grows once per item
 * (MO-meter-fill); a later value is drawn in one frame, and under reduced motion it stands at its
 * value. It carries no name: the element that holds it does.
 */
export function AmountBar({ share, height, fill, once, itemKey }: AmountBarProps): JSX.Element {
  const theme = useTheme();
  const { shouldPlay, markPlayed } = useOncePerItem(once, share > 0 ? itemKey : undefined);
  // Whether the fill grows is settled when the bar is first drawn.
  const [plays] = useState(shouldPlay);
  useEffect(() => {
    if (plays) markPlayed();
  }, [plays, markPlayed]);

  const style: ViewStyle[] = [
    FILL,
    { width: `${String(share * 100)}%` },
    fill === 'accent' ? { backgroundColor: theme.color.accent } : {},
  ];
  const paint = fill === 'meter' ? <GradientFill gradient="meter" /> : null;
  return (
    <View style={[TRACK, { height, backgroundColor: theme.color.track }]}>
      {plays ? (
        <GrowingFill style={style}>{paint}</GrowingFill>
      ) : (
        <View style={style}>{paint}</View>
      )}
    </View>
  );
}

/**
 * C-Progress: steps done, or an amount done. Steps are round bars, the done ones in the ring's
 * first color and the rest in the track color. An amount is one round track with the meter
 * gradient from its left, or the accent for the current step of a run plan; it grows once on first
 * view and never counts. No numeral.
 */
export function Progress(props: ProgressProps): JSX.Element {
  const theme = useTheme();
  const steps = props.kind === 'steps';
  const max = steps ? props.total : props.max;
  const now = steps ? props.done : props.value;

  return (
    <View
      style={steps ? STEPS : null}
      accessible={true}
      role="progressbar"
      aria-label={props.label}
      accessibilityValue={{ min: 0, max, now }}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={now}
    >
      {steps ? (
        placesOf(props.total).map((place) => (
          <View
            key={place}
            style={[
              BAR,
              {
                backgroundColor: place < props.done ? theme.color.ringStart : theme.color.track,
              },
            ]}
          />
        ))
      ) : (
        <AmountBar
          share={shareOf(props.value, props.max)}
          height={size.progress}
          fill={props.current === true ? 'accent' : 'meter'}
          once="fill"
          itemKey={props.itemKey}
        />
      )}
    </View>
  );
}
