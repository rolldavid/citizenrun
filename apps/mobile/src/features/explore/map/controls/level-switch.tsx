// MAP-level-switch: the four district levels as radios on one track. It is C-SegmentedControl's
// drawing and behaviour on the track a control over the map takes: `surface` on the overlay shadow,
// because the well a segmented control stands on elsewhere is the color of the map's water.
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { useFade, useSlide } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { MapLevel } from '../layers';

export type LevelSwitchProps = {
  level: MapLevel;
  onLevelChange: (level: MapLevel) => void;
};

/** The switch's order, which is not the layers' order. */
const LEVELS: readonly MapLevel[] = ['local', 'county', 'state', 'federal'];
const TEST_ID = 'explore.level';

type Place = { x: number; y: number; width: number; height: number };

// The track's padding and the chosen cell's corner, as C-SegmentedControl has them.
const TRACK_INSET = space.x1 - rule.hairline;
const CELL_RADIUS = radius.control - TRACK_INSET;
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const TRACK: ViewStyle = {
  flexDirection: 'row',
  alignSelf: 'flex-start',
  maxWidth: '100%',
  gap: space.pip,
  padding: TRACK_INSET,
  borderRadius: radius.control,
};
const SLOT: ViewStyle = { flexShrink: 1 };
// A scroller only where the map is narrower than the four words: it keeps the track's own position.
const SCROLLER: ViewStyle = { flexGrow: 0 };
const CELL: ViewStyle = {
  minHeight: size.segmented,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
};
// The room at a cell's side gives way on a narrow map, so the four words stay whole.
const SIDE_LEAST = space.x1;
const SIDE: ViewStyle = { width: space.x3, minWidth: SIDE_LEAST, flexShrink: 1 };
const WORDS: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};
const THUMB: ViewStyle = { position: 'absolute', left: 0, borderRadius: CELL_RADIUS };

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

/** The chosen cell's fill, which slides to the cell chosen next (MO-cut) and jumps under reduced motion. */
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
  label: string;
  chosen: boolean;
  /** The one cell in the Tab order. */
  stop: boolean;
  /** True until the sliding fill is drawn: the chosen cell then carries the fill itself. */
  filled: boolean;
  width: number | null;
  target: (cell: ViewInstance | null) => void;
  /** The width of the words, as they are drawn whole. */
  onWords: (width: number) => void;
  testID: string;
  onChoose: () => void;
};

function Cell({
  label,
  chosen,
  stop,
  filled,
  width,
  target,
  onWords,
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
      label={label}
      state={{ checked: chosen }}
      focusable={stop}
      radius={CELL_RADIUS}
      drawn={{ width: width ?? size.target, height: size.segmented }}
      testID={testID}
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
        <Animated.View
          style={[WORDS, atRest]}
          onLayout={(event: LayoutChangeEvent) => {
            onWords(event.nativeEvent.layout.width);
          }}
        >
          <Text role="label" tone="primary">
            {label}
          </Text>
        </Animated.View>
        <View style={SIDE} />
        <Animated.View style={[COVER, WORDS, whenChosen]} pointerEvents="none">
          <Text role="label" tone="onBrand" hidden={true}>
            {label}
          </Text>
        </Animated.View>
      </View>
    </Pressable>
  );
}

export function LevelSwitch({ level, onLevelChange }: LevelSwitchProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const cells = useRef<(ViewInstance | null)[]>([]);
  const [places, setPlaces] = useState<Readonly<Partial<Record<MapLevel, Place>>>>({});
  const [words, setWords] = useState<Readonly<Partial<Record<MapLevel, number>>>>({});
  // The room the switch is given: its own width, which is never more than the map lets it have.
  const [room, setRoom] = useState<number | null>(null);

  // One literal call per level, so the catalog check reads every key.
  const labelOf = (each: MapLevel): string => {
    switch (each) {
      case 'local':
        return t('explore:map.levelLocal');
      case 'county':
        return t('explore:map.levelCounty');
      case 'state':
        return t('explore:map.levelState');
      case 'federal':
        return t('explore:map.levelFederal');
    }
  };

  const chosenPlace = places[level];
  const stop = Math.max(LEVELS.indexOf(level), 0);
  // The least width that keeps every word whole: each cell's words and its sides at their least.
  const wordWidths = LEVELS.flatMap((each) => {
    const width = words[each];
    return width === undefined ? [] : [width];
  });
  const least =
    wordWidths.length === LEVELS.length
      ? wordWidths.reduce((sum, width) => sum + width + 2 * SIDE_LEAST, 0) +
        (LEVELS.length - 1) * space.pip +
        2 * TRACK_INSET
      : null;
  // Narrower than that, the track keeps its least width and scrolls sideways under the finger.
  const scrolls = least !== null && room !== null && room < least;

  const track = (
    <View
      style={[
        TRACK,
        { backgroundColor: theme.color.surface, ...elevationStyle(theme.name, 'overlay') },
        least === null ? null : { minWidth: least },
        scrolls ? { maxWidth: least } : null,
      ]}
    >
      {chosenPlace === undefined ? null : <Thumb place={chosenPlace} />}
      {LEVELS.map((each, index) => {
        const wordWidth = words[each];
        return (
          <View
            key={each}
            style={[
              SLOT,
              wordWidth === undefined ? null : { minWidth: wordWidth + 2 * SIDE_LEAST },
            ]}
            onLayout={(event) => {
              const { x, y, width, height } = event.nativeEvent.layout;
              setPlaces((before) => {
                const was = before[each];
                return was !== undefined &&
                  was.x === x &&
                  was.y === y &&
                  was.width === width &&
                  was.height === height
                  ? before
                  : { ...before, [each]: { x, y, width, height } };
              });
            }}
          >
            <Cell
              label={labelOf(each)}
              chosen={each === level}
              stop={index === stop}
              filled={chosenPlace === undefined}
              width={places[each]?.width ?? null}
              target={(cell) => {
                cells.current[index] = cell;
              }}
              onWords={(width) => {
                setWords((before) =>
                  before[each] === width ? before : { ...before, [each]: width },
                );
              }}
              testID={`${TEST_ID}-${each}`}
              onChoose={() => {
                if (each !== level) onLevelChange(each);
              }}
            />
          </View>
        );
      })}
    </View>
  );

  return (
    <View
      role="radiogroup"
      aria-label={t('explore:map.levelSwitchLabel')}
      testID={TEST_ID}
      onLayout={(event) => {
        const { width } = event.nativeEvent.layout;
        setRoom((before) => (before === width ? before : width));
      }}
      onKeyDown={(event) => {
        const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
        // A key held with Alt, Ctrl or the command key is a shortcut of the browser or the system.
        if (altKey || ctrlKey || metaKey) return;
        const step = stepOf(key);
        if (step === null) return;
        event.preventDefault();
        const index = stop + step;
        const next = LEVELS[index];
        if (next === undefined) return;
        if (next !== level) {
          playHaptic('selection');
          onLevelChange(next);
        }
        cells.current[index]?.focus();
      }}
    >
      {scrolls ? (
        <ScrollView
          horizontal={true}
          style={SCROLLER}
          showsHorizontalScrollIndicator={false}
          testID={`${TEST_ID}-scroller`}
        >
          {track}
        </ScrollView>
      ) : (
        track
      )}
    </View>
  );
}
