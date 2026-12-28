import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { HapticName } from '@/ui/haptic';
import { useFade, usePulse, useSlide } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Pressable } from './pressable';
import { ROW_OUTSET } from './row-room';
import { Text } from './text';

export type SwitchProps = {
  value: boolean;
  onChange: (value: boolean) => void;
  label: string;
  helper?: string;
  disabled?: boolean;
  /** The change is on its way: presses are ignored and the label is on the loading pulse. */
  busy?: boolean;
  testID: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flex: 1 };
const TRACK: ViewStyle = {
  width: size.switchTrack.width,
  height: size.switchTrack.height,
  borderWidth: rule.control,
  borderRadius: radius.full,
};
// The thumb stands at the middle of the track's height, and as far from its end: inside the
// track's own outline.
const THUMB_INSET = (size.switchTrack.height - size.switchThumb) / 2 - rule.control;
const THUMB: ViewStyle = {
  position: 'absolute',
  top: THUMB_INSET,
  left: THUMB_INSET,
  width: size.switchThumb,
  height: size.switchThumb,
  borderRadius: radius.full,
};
// The fill of a track or a thumb that is on, laid over its off look and faded in and out, so no
// color is tweened. It covers the track's outline too.
const ON_TRACK: ViewStyle = {
  position: 'absolute',
  top: -rule.control,
  right: -rule.control,
  bottom: -rule.control,
  left: -rule.control,
  borderRadius: radius.full,
};
const ON_THUMB: ViewStyle = { flex: 1, borderRadius: radius.full };
/** How far the thumb slides from off to on: to the same room at the track's other end. */
const THUMB_TRAVEL = size.switchTrack.width - 2 * rule.control - 2 * THUMB_INSET - size.switchThumb;

const FLIP_HAPTIC: HapticName = 'selection';

/**
 * The label of a switch that is waiting, on the loading pulse (MO-loading). Under reduced motion it
 * is held at the pulse's low point, so the wait still looks unlike rest.
 */
function PulsingLabel({ children }: { children: ReactNode }): JSX.Element {
  const pulse = usePulse(true, 'held');
  return <Animated.View style={pulse}>{children}</Animated.View>;
}

/**
 * C-Switch: a setting that is on or off and takes effect at once, in a row at least as high as the
 * smallest target with the whole row the target. The round thumb slides to its place over the
 * press duration and the on fill crossfades in (MO-cut); under reduced motion the thumb jumps and
 * the fill is the one short fade. On is the brand track with an onBrand thumb.
 */
export function Switch({
  value,
  onChange,
  label,
  helper,
  disabled = false,
  busy = false,
  testID,
}: SwitchProps): JSX.Element {
  const theme = useTheme();
  const track = disabled ? theme.color.disabledBg : theme.color.surface;
  const thumb = disabled ? theme.color.disabledText : theme.color.rule;
  const on = useFade(value);
  const slide = useSlide(value ? THUMB_TRAVEL : 0, 'press');
  const words = (
    <Text role="body" tone={disabled ? 'disabled' : 'primary'}>
      {label}
    </Text>
  );

  return (
    <Pressable
      role="switch"
      label={label}
      state={{ checked: value, busy }}
      feedback="moveAndFill"
      hover="fill"
      outset={ROW_OUTSET}
      disabled={disabled}
      testID={testID}
      {...(helper === undefined ? {} : { hint: helper })}
      {...(busy
        ? {}
        : {
            haptic: FLIP_HAPTIC,
            onPress: () => {
              onChange(!value);
            },
          })}
    >
      <View style={ROW}>
        <View style={WORDS}>
          {busy ? <PulsingLabel>{words}</PulsingLabel> : words}
          {helper === undefined ? null : (
            <Text role="caption" tone={disabled ? 'disabled' : 'secondary'}>
              {helper}
            </Text>
          )}
        </View>
        <View
          style={[
            TRACK,
            {
              backgroundColor: track,
              // A disabled track has no outline of its own: the border takes the fill.
              borderColor: disabled ? track : theme.color.rule,
            },
          ]}
        >
          {disabled ? null : (
            <Animated.View style={[ON_TRACK, { backgroundColor: theme.color.brand }, on]} />
          )}
          <Animated.View style={[THUMB, { backgroundColor: thumb }, slide]}>
            {disabled ? null : (
              <Animated.View style={[ON_THUMB, { backgroundColor: theme.color.onBrand }, on]} />
            )}
          </Animated.View>
        </View>
      </View>
    </Pressable>
  );
}
