import { useRef, useState } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import type { IconName } from '@/ui/icons';
import { useFade, useSlide } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import type { TextTone } from '@/ui/tone';

import { Icon } from './icon';
import { KeyGroup } from './key-group';
import type { KeyGroupKey } from './key-group';
import { Pressable } from './pressable';
import { Text } from './text';

export type SegmentedControlProps = {
  /** The accessible name of the group. */
  label: string;
  value: string;
  /** Two to four views of the same thing. */
  options: readonly {
    value: string;
    label: string;
    icon?: IconName;
    /** A drawing in place of the word, in the tone it is given: the label is then the cell's name alone. */
    glyph?: (tone: TextTone) => ReactNode;
  }[];
  onChange: (value: string) => void;
  /** The ground the control stands on. The track is the well on either. */
  ground?: 'bg' | 'surface';
  /** Default false: as wide as its cells. True: the full width of its place, in equal cells. */
  fill?: boolean;
  testID: string;
};

type Option = SegmentedControlProps['options'][number];
/** Where a cell lies in the track, as the track laid it out. */
type Place = { x: number; y: number; width: number; height: number };

// The track's padding: a step of space less a hairline.
const TRACK_INSET = space.x1 - rule.hairline;
// The chosen cell follows the track's corner from inside its padding.
const CELL_RADIUS = radius.control - TRACK_INSET;
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// As wide as its cells and no wider, wherever it stands, and never wider than its place.
const TRACK: ViewStyle = {
  flexDirection: 'row',
  alignSelf: 'flex-start',
  maxWidth: '100%',
  gap: space.pip,
  padding: TRACK_INSET,
  borderRadius: radius.control,
};
// A cell gives way where the track has less room than its cells ask for.
const SLOT: ViewStyle = { flexShrink: 1 };
const TRACK_FILL: ViewStyle = { alignSelf: 'stretch' };
const SLOT_FILL: ViewStyle = { flex: 1, minWidth: 0 };
const CELL: ViewStyle = {
  minHeight: size.segmented,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
};
// The room at a cell's side. It is what gives way in a narrow track, so the words stay whole.
const SIDE: ViewStyle = { width: space.x3, minWidth: space.x1, flexShrink: 1 };
const WORDS: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  gap: space.x2,
};
const THUMB: ViewStyle = { position: 'absolute', left: 0, borderRadius: CELL_RADIUS };

const LEAST_CELLS = 2;
const MOST_CELLS = 4;

/** The step an arrow key takes along the cells: on to the next, or back to the one before. */
function stepOf(key: string): 1 | -1 | null {
  switch (key) {
    case 'ArrowRight':
      return 1;
    case 'ArrowLeft':
      return -1;
    default:
      return null;
  }
}

/** A cell's icon and word in one tone. */
function Words({ option, tone }: { option: Option; tone: TextTone }): JSX.Element {
  if (option.glyph !== undefined) return <>{option.glyph(tone)}</>;
  return (
    <>
      {option.icon === undefined ? null : <Icon name={option.icon} size="small" tone={tone} />}
      <Text role="label" tone={tone}>
        {option.label}
      </Text>
    </>
  );
}

/**
 * The chosen cell's brand fill, which slides to the cell chosen next (MO-cut) and jumps there under
 * reduced motion. It is drawn once the track has laid its cells out.
 */
function Thumb({ place }: { place: Place }): JSX.Element {
  const theme = useTheme();
  const slide = useSlide(place.x, 'snap');
  return (
    <Animated.View
      style={[
        THUMB,
        {
          top: place.y,
          width: place.width,
          height: place.height,
          backgroundColor: theme.color.selectedBg,
          ...elevationStyle(theme.name, 'brand'),
        },
        slide,
      ]}
      pointerEvents="none"
    />
  );
}

type CellProps = {
  option: Option;
  chosen: boolean;
  /** The one cell in the Tab order. */
  stop: boolean;
  /** True until the sliding fill is drawn: the chosen cell then carries the fill itself. */
  filled: boolean;
  /** The cell's width as laid out; null until then. */
  width: number | null;
  target: Ref<ViewInstance>;
  testID: string;
  onChoose: () => void;
};

/** One cell: a radio whose words are drawn twice, at rest and chosen, and crossfade between the two. */
function Cell({
  option,
  chosen,
  stop,
  filled,
  width,
  target,
  testID,
  onChoose,
}: CellProps): JSX.Element {
  const theme = useTheme();
  const atRest = useFade(!chosen);
  const whenChosen = useFade(chosen);
  return (
    <Pressable
      ref={target}
      role="radio"
      label={option.label}
      state={{ checked: chosen }}
      focusable={stop}
      radius={CELL_RADIUS}
      drawn={{ width: width ?? size.target, height: size.segmented }}
      testID={testID}
      // The chosen cell is pressed to no effect: it plays nothing and keeps its fill under a pointer.
      {...(chosen
        ? { feedback: 'none' as const }
        : {
            feedback: 'fill' as const,
            hover: 'fill' as const,
            haptic: 'selection' as const,
            onPress: onChoose,
          })}
    >
      <View style={CELL}>
        {chosen && filled ? (
          <View
            style={[
              COVER,
              {
                borderRadius: CELL_RADIUS,
                backgroundColor: theme.color.selectedBg,
                ...elevationStyle(theme.name, 'brand'),
              },
            ]}
          />
        ) : null}
        <View style={SIDE} />
        <Animated.View style={[WORDS, atRest]}>
          <Words option={option} tone="primary" />
        </Animated.View>
        <View style={SIDE} />
        <Animated.View style={[COVER, WORDS, whenChosen]} pointerEvents="none">
          <Words option={option} tone="onBrand" />
        </Animated.View>
      </View>
    </Pressable>
  );
}

/**
 * C-SegmentedControl: two to four views of the same thing, as radios on one well track. The chosen
 * cell is the brand fill with the brand glow; it slides to the cell chosen next and the words
 * crossfade (MO-cut), and under reduced motion it jumps. The control is one Tab stop: the arrow
 * keys move the choice and the focus with it, and stop at the ends.
 */
export function SegmentedControl({
  label,
  value,
  options,
  onChange,
  fill = false,
  testID,
}: SegmentedControlProps): JSX.Element {
  const theme = useTheme();
  const cells = useRef<(ViewInstance | null)[]>([]);
  const [places, setPlaces] = useState<Readonly<Record<string, Place>>>({});

  if (__DEV__ && (options.length < LEAST_CELLS || options.length > MOST_CELLS)) {
    throw new Error('A segmented control has two to four options');
  }

  const chosenPlace = places[value];
  // The one cell in the Tab order: the chosen one, or the first where the value is none of them.
  const stop = Math.max(
    options.findIndex((option) => option.value === value),
    0,
  );

  const choose = (next: string): void => {
    if (next !== value) {
      onChange(next);
    }
  };

  const onKeyDown = (event: KeyGroupKey): void => {
    const step = stepOf(event.key);
    if (step === null) {
      return;
    }
    event.preventDefault();
    const index = stop + step;
    const next = options[index];
    if (next === undefined) {
      return;
    }
    if (next.value !== value) {
      playHaptic('selection');
      onChange(next.value);
    }
    cells.current[index]?.focus();
  };

  return (
    <KeyGroup role="radiogroup" accessibilityLabel={label} testID={testID} onKeyDown={onKeyDown}>
      <View style={[TRACK, fill ? TRACK_FILL : null, { backgroundColor: theme.color.well }]}>
        {chosenPlace === undefined ? null : <Thumb place={chosenPlace} />}
        {options.map((option, index) => (
          <View
            key={option.value}
            style={fill ? SLOT_FILL : SLOT}
            onLayout={(event) => {
              const { x, y, width, height } = event.nativeEvent.layout;
              setPlaces((before) => {
                const was = before[option.value];
                return was !== undefined &&
                  was.x === x &&
                  was.y === y &&
                  was.width === width &&
                  was.height === height
                  ? before
                  : { ...before, [option.value]: { x, y, width, height } };
              });
            }}
          >
            <Cell
              option={option}
              chosen={option.value === value}
              stop={index === stop}
              filled={chosenPlace === undefined}
              width={places[option.value]?.width ?? null}
              target={(cell) => {
                cells.current[index] = cell;
              }}
              testID={`${testID}-${option.value}`}
              onChoose={() => {
                choose(option.value);
              }}
            />
          </View>
        ))}
      </View>
    </KeyGroup>
  );
}
