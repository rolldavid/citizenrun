import type { JSX } from 'react';
import { useState } from 'react';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { fixed, opacity, radius, size, space } from '@/ui/tokens';
import { useKeepsFocus } from '@/ui/use-keeps-focus';

import { sizeAt, sizePlace } from './amounts';

const MOST = 100;
const STEP = 5;
/** The rail is this tall where there is room, and leaves this much of a low place clear. */
const TALL = 5 * size.target;
const CLEAR = 2 * space.x4;
const WIDE = size.slider.track * 2;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const EDGE: ViewStyle = { position: 'absolute', left: 0 };
// The thumb draws the focus ring, so the browser draws none of its own round the whole target.
const TARGET: ViewStyle = {
  width: size.target,
  alignItems: 'center',
  outlineStyle: 'solid',
  outlineWidth: 0,
};
const THUMB: ViewStyle = {
  position: 'absolute',
  width: size.slider.thumb,
  height: size.slider.thumb,
  borderRadius: radius.full,
};

/**
 * How large the words are while they are typed on a phone: a rail at the left edge, wide where it is
 * much and thin where it is little.
 */
export function SizeRail({
  room,
  label,
  scale,
  onScale,
  testID,
}: {
  /** The height there is over the keyboard. */
  room: number;
  label: string;
  scale: number;
  onScale: (scale: number) => void;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  // The words keep the keyboard while their size changes.
  const rail = useKeepsFocus(true);
  const tall = Math.max(Math.min(TALL, room - CLEAR), size.target);
  const travel = tall - size.slider.thumb;
  const at = Math.min(Math.max(sizePlace(scale), 0), MOST);
  const set = (next: number): void => {
    const to = Math.min(Math.max(Math.round(next), 0), MOST);
    if (to !== at) onScale(sizeAt(to));
  };
  const setAt = (y: number): void => {
    set(MOST - ((y - size.slider.thumb / 2) / travel) * MOST);
  };
  const pan = usePanGesture({
    minDistance: 0,
    onUpdate: (event) => {
      'worklet';
      scheduleOnRN(setAt, event.y);
    },
  });
  const tap = useTapGesture({
    onActivate: (event) => {
      'worklet';
      scheduleOnRN(setAt, event.y);
    },
  });
  const gesture = useSimultaneousGestures(pan, tap);
  return (
    <GestureHandlerRootView
      style={[EDGE, { top: (room - tall) / 2, width: size.target, height: tall }]}
    >
      <GestureDetector gesture={gesture} touchAction="none">
        <View
          ref={rail}
          collapsable={false}
          style={[TARGET, { height: tall }]}
          focusable={true}
          tabIndex={0}
          accessible={true}
          accessibilityRole="adjustable"
          aria-label={label}
          accessibilityValue={{ min: 0, max: MOST, now: at }}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={MOST}
          aria-valuenow={at}
          accessibilityActions={ACTIONS}
          onAccessibilityAction={(event: AccessibilityActionEvent): void => {
            set(event.nativeEvent.actionName === 'increment' ? at + STEP : at - STEP);
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onKeyDown={(event) => {
            const { key } = event.nativeEvent;
            const step =
              key === 'ArrowUp' || key === 'ArrowRight'
                ? STEP
                : key === 'ArrowDown' || key === 'ArrowLeft'
                  ? -STEP
                  : 0;
            if (step === 0) return;
            event.preventDefault();
            set(at + step);
          }}
          testID={testID}
        >
          <Svg width={WIDE} height={tall} aria-hidden={true}>
            <Path
              d={`M 0 0 H ${String(WIDE)} L ${String(WIDE / 2)} ${String(tall)} Z`}
              // Light on any picture, with the dark line that holds it on a light one.
              fill={fixed.studioLine}
              fillOpacity={opacity.mediaControl}
              stroke={fixed.studioLineKey}
              strokeOpacity={opacity.studioSheer}
            />
          </Svg>
          <View
            pointerEvents="none"
            style={[
              THUMB,
              elevationStyle(theme.name, 'raised'),
              { top: (travel * (MOST - at)) / MOST, backgroundColor: fixed.studioLine },
              focused ? focusRingStyle(theme, radius.full) : null,
            ]}
          />
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
