import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { ICONS } from '@/ui/icons';
import { motion, useFade, useReducedMotion, useSettleValue } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { fixed, radius, rule, size, space } from '@/ui/tokens';

import { reachOf } from './box-geometry';
import type { BoxPlace, HandleName, HandlePlace } from './box-geometry';
import type { LiveBox } from './live-box';
import { useDrawn } from './use-drawn';

const LAYER: ViewStyle = { position: 'absolute', left: 0, top: 0 };
const OUTER: ViewStyle = {
  position: 'absolute',
  borderColor: fixed.studioLineKey,
  borderWidth: rule.hairline,
  borderRadius: size.studioFrameRadius + rule.hairline,
};
const LINE: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  borderColor: fixed.studioLine,
  borderWidth: size.studioFrameLine,
  borderRadius: size.studioFrameRadius,
};
const INNER: ViewStyle = {
  position: 'absolute',
  top: size.studioFrameLine,
  left: size.studioFrameLine,
  right: size.studioFrameLine,
  bottom: size.studioFrameLine,
  borderColor: fixed.studioLineKey,
  borderWidth: rule.hairline,
  borderRadius: size.studioFrameRadius - rule.hairline,
};
const TARGET: ViewStyle = {
  position: 'absolute',
  left: -size.target / 2,
  top: -size.target / 2,
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};
const KNOB: ViewStyle = {
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.full,
  backgroundColor: fixed.studioLine,
  borderColor: fixed.studioLineKey,
  borderWidth: rule.control,
};
const STEM: ViewStyle = {
  position: 'absolute',
  left: -(size.studioFrameLine / 2 + rule.hairline),
  width: size.studioFrameLine + 2 * rule.hairline,
  height: size.studioTurnStem,
  backgroundColor: fixed.studioLine,
  borderColor: fixed.studioLineKey,
  borderLeftWidth: rule.hairline,
  borderRightWidth: rule.hairline,
};

/**
 * What a pointer shows over each handle, before the box is turned. They are web styles that only the
 * generated Expo types know, so a build without those takes them as they are.
 */
const CURSOR: Readonly<Record<HandleName, object>> = {
  nw: { cursor: 'nwse-resize' },
  se: { cursor: 'nwse-resize' },
  ne: { cursor: 'nesw-resize' },
  sw: { cursor: 'nesw-resize' },
  w: { cursor: 'ew-resize' },
  e: { cursor: 'ew-resize' },
  turn: { cursor: 'grab' },
};

function Knob({ name }: { name: HandleName }): JSX.Element {
  switch (name) {
    case 'turn': {
      const Turn = ICONS.turnRight;
      return (
        <View style={[KNOB, { width: size.studioTurnHandle, height: size.studioTurnHandle }]}>
          <Turn px={size.icon.small} color={fixed.studioLineKey} />
        </View>
      );
    }
    case 'w':
    case 'e':
      return <View style={[KNOB, size.studioSideHandle]} />;
    case 'nw':
    case 'ne':
    case 'sw':
    case 'se':
      return <View style={[KNOB, { width: size.studioHandle, height: size.studioHandle }]} />;
  }
}

/** Points the drawn frame takes from its words: the words' own size and the gap round them. */
type Words = { width: number; height: number; scale: number };

/** One handle, on its corner or edge of the frame at whatever size the frame has now. */
function Handle({
  handle,
  sides,
  id,
  words,
  live,
  testID,
}: {
  handle: HandlePlace;
  /** True where a handle stands at each side too. */
  sides: boolean;
  id: string;
  words: Words;
  live: LiveBox;
  testID: string;
}): JSX.Element {
  const { name } = handle;
  const across = Math.sign(handle.x);
  const down = Math.sign(handle.y);
  const { width, height, scale } = words;
  const at = useDrawn(() => {
    'worklet';
    const grown = live.id.get() === id ? live.scale.get() / scale : 1;
    const wide = width * grown + 2 * size.studioFrameGap;
    const high = height * grown + 2 * size.studioFrameGap;
    const y = name === 'turn' ? high / 2 + size.studioTurnStem : reachOf(high, sides);
    return {
      transform: [{ translateX: across * reachOf(wide, true) }, { translateY: down * y }],
    };
  }, [live, id, name, across, down, sides, width, height, scale]);
  return (
    <Animated.View style={[TARGET, CURSOR[name], at]} testID={testID}>
      <Knob name={name} />
    </Animated.View>
  );
}

/**
 * The frame round the selected box, turned with it, and its handles. It lies over the stage, not
 * inside the slide, so a box at an edge keeps every handle. While it is moved the frame shows alone.
 */
export function SelectionFrame({
  place,
  scale,
  live,
  handles,
  testID,
}: {
  place: BoxPlace;
  /** The scale the box's place was worked out at. */
  scale: number;
  live: LiveBox;
  handles: readonly HandlePlace[];
  testID: string;
}): JSX.Element {
  const { id, x, y, turn } = place;
  const width = place.width - 2 * size.studioFrameGap;
  const height = place.height - 2 * size.studioFrameGap;
  const words = { width, height, scale };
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
  const stemHeight = height / 2 + size.studioFrameGap;
  const turnHandle = handles.find((handle) => handle.name === 'turn');
  const stem = useDrawn(() => {
    'worklet';
    const grown = live.id.get() === id ? live.scale.get() / scale : 1;
    const from = (stemHeight - size.studioFrameGap) * grown + size.studioFrameGap;
    const under = turnHandle !== undefined && turnHandle.y > 0;
    return { transform: [{ translateY: under ? from : -from - size.studioTurnStem }] };
  }, [live, id, scale, stemHeight, turnHandle]);
  return (
    <Animated.View style={[LAYER, anchor]} pointerEvents="box-none">
      {turnHandle === undefined ? null : (
        <Animated.View style={[STEM, stem]} pointerEvents="none" />
      )}
      <Animated.View style={[OUTER, outline]} pointerEvents="none" testID={testID}>
        <View style={LINE} />
        <View style={INNER} />
      </Animated.View>
      {handles.map((handle) => (
        <Handle
          sides={handles.some(({ name }) => name === 'w')}
          key={handle.name}
          handle={handle}
          id={id}
          words={words}
          live={live}
          testID={`${testID.replace(/-frame$/, '')}-handle-${handle.name}`}
        />
      ))}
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
