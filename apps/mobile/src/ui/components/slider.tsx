import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import { useTouchAction } from '@/ui/touch-action';

export type SliderProps = {
  /** The accessible name. */
  label: string;
  /** 0 to 100. */
  value: number;
  /** Called with a whole number for each step the thumb takes, while it is dragged too. */
  onChange: (value: number) => void;
  /** What stands before the track and after it: small signs of less and more. */
  less?: ReactNode;
  more?: ReactNode;
  testID: string;
};

const MOST = 100;
const STEP = 1;
const LARGE_STEP = 10;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];
/** How far a finger goes across before it drags the thumb, and down before the page scrolls. */
const DRAG_FROM: [number, number] = [-2, 2];
const SCROLL_FROM: [number, number] = [-size.icon.standard, size.icon.standard];

const ROW: ViewStyle = { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' };
const SIGN: ViewStyle = { width: size.icon.medium, alignItems: 'center' };
const ROOT: ViewStyle = { flex: 1, minWidth: 0, marginHorizontal: space.x2 };
// The thumb draws the focus ring, so the browser draws none of its own round the whole target.
const TARGET: ViewStyle = {
  height: size.target,
  justifyContent: 'center',
  outlineStyle: 'solid',
  outlineWidth: 0,
};
const TRACK: ViewStyle = { height: size.slider.track, borderRadius: radius.full };
const DONE: ViewStyle = { height: size.slider.track, borderRadius: radius.full };
const THUMB: ViewStyle = {
  position: 'absolute',
  width: size.slider.thumb,
  height: size.slider.thumb,
  borderRadius: radius.full,
  borderWidth: rule.focus,
};

function kept(value: number): number {
  return Math.min(Math.max(Math.round(value), 0), MOST);
}

/** The value a key press goes to; null for a key the slider leaves alone. */
function afterKey(key: string, large: boolean, value: number): number | null {
  const step = large ? LARGE_STEP : STEP;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return value + step;
    case 'ArrowLeft':
    case 'ArrowDown':
      return value - step;
    case 'PageUp':
      return value + LARGE_STEP;
    case 'PageDown':
      return value - LARGE_STEP;
    case 'Home':
      return 0;
    case 'End':
      return MOST;
    default:
      return null;
  }
}

/**
 * C-Slider: one amount between little and much, set by dragging the thumb, by a press anywhere on
 * the track, or with the arrow keys. The caller holds the value; the thumb stands where it says.
 */
export function Slider({ label, value, onChange, less, more, testID }: SliderProps): JSX.Element {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const [focused, setFocused] = useState(false);
  const travel = Math.max(width - size.slider.thumb, 0);
  const at = kept(value);

  const set = (next: number): void => {
    const to = kept(next);
    if (to !== at) onChange(to);
  };
  const setAt = (x: number): void => {
    if (travel > 0) set(((x - size.slider.thumb / 2) / travel) * MOST);
  };

  const pan = usePanGesture(
    useTouchAction('pan-y', {
      activeOffsetX: DRAG_FROM,
      failOffsetY: SCROLL_FROM,
      onUpdate: (event) => {
        'worklet';
        scheduleOnRN(setAt, event.x);
      },
    }),
  );
  const tap = useTapGesture(
    useTouchAction('pan-y', {
      onActivate: (event) => {
        'worklet';
        scheduleOnRN(setAt, event.x);
      },
    }),
  );
  const gesture = useSimultaneousGestures(pan, tap);
  const left = (travel * at) / MOST;

  return (
    <View style={ROW}>
      {less === undefined ? null : <View style={SIGN}>{less}</View>}
      <GestureHandlerRootView style={ROOT}>
        <GestureDetector gesture={gesture} touchAction="pan-y">
          <View
            collapsable={false}
            style={TARGET}
            focusable={true}
            tabIndex={0}
            accessible={true}
            accessibilityRole="adjustable"
            aria-label={label}
            accessibilityValue={{ min: 0, max: MOST, now: at }}
            aria-valuemin={0}
            aria-valuemax={MOST}
            aria-valuenow={at}
            accessibilityActions={ACTIONS}
            onAccessibilityAction={(event: AccessibilityActionEvent): void => {
              const { actionName } = event.nativeEvent;
              if (actionName === 'increment') set(at + LARGE_STEP);
              if (actionName === 'decrement') set(at - LARGE_STEP);
            }}
            onFocus={() => {
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
            }}
            onKeyDown={(event) => {
              const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
              if (altKey || ctrlKey || metaKey) return;
              const next = afterKey(key, shiftKey, at);
              if (next === null) return;
              event.preventDefault();
              set(next);
            }}
            onLayout={(event) => {
              setWidth(event.nativeEvent.layout.width);
            }}
            testID={testID}
          >
            <View style={[TRACK, { backgroundColor: theme.color.well }]}>
              <View
                style={[
                  DONE,
                  { width: left + size.slider.thumb / 2, backgroundColor: theme.color.brand },
                ]}
              />
            </View>
            <View
              pointerEvents="none"
              style={[
                THUMB,
                elevationStyle(theme.name, 'raised'),
                { left, backgroundColor: theme.color.brand, borderColor: theme.color.surface },
                focused ? focusRingStyle(theme, radius.full) : null,
              ]}
            />
          </View>
        </GestureDetector>
      </GestureHandlerRootView>
      {more === undefined ? null : <View style={SIGN}>{more}</View>}
    </View>
  );
}
