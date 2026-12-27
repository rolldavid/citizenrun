import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { motion, useFade, useReducedMotion, useSettleValue } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { fixed, opacity, radius, rule, size, space } from '@/ui/tokens';

import type { BoxPlace, CornerName } from './box-geometry';
import type { LiveBox } from './live-box';
import { useDrawn } from './use-drawn';

const LAYER: ViewStyle = { position: 'absolute', left: 0, top: 0 };
const FRAME: ViewStyle = { position: 'absolute' };
const LINE: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  borderColor: fixed.studioLine,
  borderWidth: rule.hairline,
  borderRadius: size.studioFrameRadius,
};
// One sheer dark line outside the light one, so that it shows on white too.
const KEYLINE: ViewStyle = {
  position: 'absolute',
  top: -rule.hairline,
  left: -rule.hairline,
  right: -rule.hairline,
  bottom: -rule.hairline,
  borderColor: fixed.studioLineKey,
  borderWidth: rule.hairline,
  borderRadius: size.studioFrameRadius + rule.hairline,
  opacity: opacity.studioGrid,
};
/** A round corner of the frame: what is pulled is the corner itself, which it stands on. */
const KNOB: ViewStyle = {
  position: 'absolute',
  width: size.studioHandle,
  height: size.studioHandle,
  borderRadius: radius.full,
  backgroundColor: fixed.studioLine,
  borderColor: fixed.studioLineKey,
  borderWidth: rule.hairline,
};
const OUT = -size.studioHandle / 2;
const CORNERS: Readonly<Record<CornerName, ViewStyle>> = {
  nw: { left: OUT, top: OUT },
  ne: { right: OUT, top: OUT },
  sw: { left: OUT, bottom: OUT },
  se: { right: OUT, bottom: OUT },
};
const CORNER_NAMES = ['nw', 'ne', 'sw', 'se'] as const satisfies readonly CornerName[];

/**
 * The thin line round a box, turned with it: with its four corners round the one that is selected,
 * and without them round the one a pointer is over. It lies over the stage, not inside the slide, so
 * a box at an edge keeps every corner. It takes no press: the stage asks the geometry.
 */
export function SelectionFrame({
  place,
  scale,
  live,
  corners,
  testID,
}: {
  place: BoxPlace;
  /** The scale the box's place was worked out at. */
  scale: number;
  live: LiveBox;
  corners: boolean;
  testID: string;
}): JSX.Element {
  const { id, x, y, turn } = place;
  const width = place.width - 2 * size.studioFrameGap;
  const height = place.height - 2 * size.studioFrameGap;
  const anchor = useDrawn(() => {
    'worklet';
    const held = live.id.get() === id;
    return {
      transform: [
        { translateX: held ? live.x.get() : x },
        { translateY: held ? live.y.get() : y },
        { rotate: `${String(held ? live.turn.get() : turn)}deg` },
      ],
    };
  }, [live, id, x, y, turn]);
  const outline = useDrawn(() => {
    'worklet';
    const grown = live.id.get() === id ? live.scale.get() / scale : 1;
    const wide = width * grown + 2 * size.studioFrameGap;
    const high = height * grown + 2 * size.studioFrameGap;
    return { left: -wide / 2, top: -high / 2, width: wide, height: high };
  }, [live, id, scale, width, height]);
  return (
    <Animated.View style={[LAYER, anchor]} pointerEvents="none">
      <Animated.View style={[FRAME, outline]} testID={testID}>
        <View style={KEYLINE} />
        <View style={LINE} />
        {corners
          ? CORNER_NAMES.map((name) => (
              <View
                key={name}
                style={[KNOB, CORNERS[name]]}
                testID={`${testID.replace(/-frame$/, '')}-handle-${name}`}
              />
            ))
          : null}
      </Animated.View>
    </Animated.View>
  );
}

/** The line through a box that is upright, on its side or half way while two fingers turn it. */
export function TurnGuide({
  live,
  length,
  origin,
  testID,
}: {
  live: LiveBox;
  length: number;
  /** The canvas's corner on the stage. */
  origin: { x: number; y: number };
  testID: string;
}): JSX.Element {
  const { x: left, y: top } = origin;
  const at = useDrawn(() => {
    'worklet';
    return {
      transform: [
        { translateX: live.x.get() - left - length },
        { translateY: live.y.get() - top },
        { rotate: `${String(live.turn.get())}deg` },
      ],
    };
  }, [live, length, left, top]);
  return (
    <Animated.View
      style={[LAYER, { width: 2 * length, marginTop: -rule.hairline }, at]}
      pointerEvents="none"
      testID={testID}
    >
      <View style={{ height: rule.hairline, backgroundColor: fixed.studioLineKey }} />
      <View style={{ height: rule.hairline, backgroundColor: fixed.studioLine }} />
      <View style={{ height: rule.hairline, backgroundColor: fixed.studioLineKey }} />
    </Animated.View>
  );
}

const PLACED: ViewStyle = { position: 'absolute' };
const DISC: ViewStyle = {
  position: 'absolute',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.full,
};
const CHIP: ViewStyle = {
  position: 'absolute',
  width: size.target * 2,
  alignItems: 'center',
};
const CHIP_FILL: ViewStyle = {
  borderRadius: radius.full,
  paddingVertical: space.x1,
  paddingHorizontal: space.x3,
};
/** From the box's centre to the chip that shows its angle. */
const CHIP_AWAY = size.target + space.x6;

/** A line across the canvas that the box under the hand is on, with its keyline beside it. */
export function Guide({
  axis,
  at,
  testID,
}: {
  axis: 'x' | 'y';
  at: number;
  testID: string;
}): JSX.Element {
  const across: ViewStyle =
    axis === 'x'
      ? { left: at - rule.hairline, top: 0, bottom: 0, flexDirection: 'row' }
      : { top: at - rule.hairline, left: 0, right: 0 };
  const line = (color: string): ViewStyle => ({
    backgroundColor: color,
    ...(axis === 'x' ? { width: rule.hairline } : { height: rule.hairline }),
  });
  return (
    <View style={[PLACED, across]} pointerEvents="none" testID={testID}>
      <View style={line(fixed.studioLineKey)} />
      <View style={line(fixed.studioLine)} />
      <View style={line(fixed.studioLineKey)} />
    </View>
  );
}

/** The angle of a box while it is turned; in brand while the turn is snapped. */
export function DegreeChip({
  place,
  text,
  snapped,
}: {
  place: BoxPlace;
  text: string;
  snapped: boolean;
}): JSX.Element {
  const theme = useTheme();
  const above = place.y > 2 * CHIP_AWAY;
  return (
    <View
      style={[
        CHIP,
        {
          left: place.x - size.target,
          top: place.y + (above ? -CHIP_AWAY : CHIP_AWAY) - space.x3,
        },
      ]}
      pointerEvents="none"
      aria-hidden={true}
    >
      <View
        style={[
          CHIP_FILL,
          { backgroundColor: snapped ? theme.color.brand : theme.color.inverseBg },
        ]}
      >
        <Text role="meta" tone={snapped ? 'onBrand' : 'inverse'} tabular={true}>
          {text}
        </Text>
      </View>
    </View>
  );
}

/** The bin a finger drops a box on, at the foot of the canvas (MO-bin). */
export function Bin({
  over,
  x,
  y,
  testID,
}: {
  over: boolean;
  x: number;
  y: number;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const { value, settle } = useSettleValue(1);
  const [come, setCome] = useState(false);
  const fade = useFade(come);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setCome(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    if (!reduced) scheduleOnUI(settle, over ? motion.scale.like : 1, 'snap');
  }, [over, reduced, settle]);
  const grown = useDrawn(() => {
    'worklet';
    return { transform: [{ scale: value.get() }] };
  }, [value]);
  const side = size.studioBin;
  return (
    <Animated.View
      style={[DISC, { left: x - side / 2, top: y - side / 2, width: side, height: side }, fade]}
      pointerEvents="none"
      testID={testID}
    >
      <Animated.View
        style={[
          DISC,
          {
            width: side,
            height: side,
            backgroundColor: over ? theme.color.danger : theme.color.mediaControlBg,
          },
          grown,
        ]}
      >
        <Icon name="trash" size="standard" tone={over ? 'inverse' : 'onMedia'} />
      </Animated.View>
    </Animated.View>
  );
}
