import { useState } from 'react';
import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import type { PressableProps } from './pressable';
import { Text } from './text';

export type ChipProps = {
  label: string;
  /** Given, the chip is a choice: a checkbox unless `role` says otherwise. */
  selected?: boolean;
  /** 'md' (default): a control of a row. 'sm': a round chip in a list of choices or tags. */
  size?: 'md' | 'sm';
  /**
   * Default false: a raised chip on the page's ground. True: the chip stands on a surface, where a
   * raised one would not show, so it is filled with the well until it is chosen.
   */
  onSurface?: boolean;
  /** Without it, and without `onRemove`, the chip is display-only and has no target. */
  onPress?: () => void;
  /** Adds the close icon at the chip's right end, a target of its own. */
  onRemove?: () => void;
  /** The accessible name of the close icon's target; required with `onRemove`. */
  removeLabel?: string;
  /** Default 'checkbox' when `selected` is given, else 'button'. A chip of a C-ChipRow is a 'radio'. */
  role?: 'button' | 'checkbox' | 'radio';
  /** A chip that opens something says whether it is open. */
  expanded?: boolean;
  /** Default true. A C-ChipRow leaves only its current chip in the Tab order. */
  focusable?: boolean;
  /** Reaches the chip's press target, so a group can move focus to it and a popover can stand by it. */
  ref?: Ref<ViewInstance>;
  testID: string;
};

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// In a row the chip is as wide as its label, and never wider than the row: a long label wraps.
const ROOT: ViewStyle = { maxWidth: '100%' };
const BODY: ViewStyle = {
  justifyContent: 'center',
  paddingLeft: space.x3,
  // The room a second line of the label needs.
  paddingVertical: space.x1,
};
const REMOVE_ZONE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  width: size.target,
  justifyContent: 'center',
};
// The close icon is drawn toward the chip's end of its target, as far from the edge as the label
// is from the other one.
const REMOVE: ViewStyle = {
  width: size.target,
  alignItems: 'flex-end',
  justifyContent: 'center',
  paddingRight: space.x3,
};
// The label ends a step before the close icon, not at the edge of the icon's target.
const BESIDE_REMOVE = space.x2 + size.icon.small + space.x3;

/**
 * C-Chip: a plain chip with no issue. A raised surface chip with its label, round when small.
 * Selected is the brand fill with the brand glow, fading in (MO-cut); nothing else of it moves. With
 * `onRemove` a close icon stands at its right end as a target of its own, beside the chip's and
 * never inside it. With no `onPress` the chip is drawn and takes no press.
 */
export function Chip({
  label,
  selected,
  size: sizeName = 'md',
  onSurface = false,
  onPress,
  onRemove,
  removeLabel,
  role,
  expanded,
  focusable = true,
  ref,
  testID,
}: ChipProps): JSX.Element {
  const theme = useTheme();
  // What a small chip measures, so its target is given the reach it is short of.
  const [drawn, setDrawn] = useState<{ width: number; height: number } | null>(null);
  const on = selected === true;
  const chosen = useFade(on);

  if (__DEV__ && onRemove !== undefined && removeLabel === undefined) {
    throw new Error('A chip that can be removed needs a removeLabel');
  }

  const small = sizeName === 'sm';
  const least = small ? size.chipSmall : size.chip;
  const corner = small ? radius.full : radius.control;
  const tone = on ? 'onBrand' : 'primary';
  const chipRole = role ?? (selected === undefined ? 'button' : 'checkbox');
  const state: NonNullable<PressableProps['state']> = {
    ...(chipRole === 'button' ? {} : { checked: on }),
    ...(expanded === undefined ? {} : { expanded }),
  };

  const body = (
    <View
      style={[
        BODY,
        { minHeight: least, paddingRight: onRemove === undefined ? space.x3 : BESIDE_REMOVE },
      ]}
    >
      {/* The chosen fill fades in over the chip and over its hover fill: a chosen chip keeps its ground under a pointer. */}
      <Animated.View
        style={[COVER, { borderRadius: corner, backgroundColor: theme.color.selectedBg }, chosen]}
        pointerEvents="none"
      />
      <Text role="label" tone={tone}>
        {label}
      </Text>
    </View>
  );

  return (
    <View
      style={[
        ROOT,
        {
          borderRadius: corner,
          backgroundColor: onSurface ? theme.color.well : theme.color.surface,
          ...(onSurface && !on ? {} : elevationStyle(theme.name, on ? 'brand' : 'raised')),
        },
      ]}
      {...(onPress === undefined
        ? // A chip with no target of its own carries the id itself.
          { testID }
        : small
          ? {
              onLayout: (event: LayoutChangeEvent) => {
                const { width, height } = event.nativeEvent.layout;
                setDrawn({ width, height });
              },
            }
          : {})}
    >
      {onPress === undefined ? (
        body
      ) : (
        <Pressable
          role={chipRole}
          label={label}
          state={state}
          haptic="selection"
          feedback="fill"
          hover="fill"
          radius={corner}
          focusable={focusable}
          testID={testID}
          onPress={onPress}
          {...(small ? { drawn: drawn ?? { width: size.target, height: size.chipSmall } } : {})}
          {...(ref === undefined ? {} : { ref })}
        >
          {body}
        </Pressable>
      )}
      {onRemove === undefined ? null : (
        // Beside the chip's target, never inside it: a press on the icon is the icon's alone.
        <View style={REMOVE_ZONE}>
          <Pressable
            role="button"
            label={removeLabel ?? ''}
            pressScale="icon"
            radius={corner}
            drawn={{ width: size.target, height: least }}
            testID={`${testID}-remove`}
            onPress={onRemove}
          >
            <View style={[REMOVE, { height: least }]}>
              <Icon name="close" size="small" tone={tone} />
            </View>
          </Pressable>
        </View>
      )}
    </View>
  );
}
