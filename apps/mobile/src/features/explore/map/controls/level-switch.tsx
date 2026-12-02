// MAP-level-switch: the four district levels as radios on one track. It is C-SegmentedControl's
// drawing and behaviour on the track a control over the map takes: `surface` on the overlay shadow,
// because the well a segmented control stands on elsewhere is the color of the map's water. On a map
// narrower than the four words the track scrolls inside a window of the same drawing, with a cue at
// each end the track goes on past.
import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { useFade, useReducedMotion, useSlide } from '@/ui/motion';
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
// Where the map is narrower than the four words the track scrolls sideways in a window, and the
// window is what stands on the map: it takes the track's corners, its surface and its shadow.
const WINDOW: ViewStyle = { borderRadius: radius.control };
// The room a focused cell's ring takes round it, and what of it reaches past the track's padding.
const RING_ROOM = rule.focus + rule.focusGap;
const RING_PAST_TRACK = RING_ROOM - TRACK_INSET;
// The room the chosen cell's glow takes under the track.
const GLOW_ROOM = space.x4;
// The scroller gives the ring and the glow their room inside what it scrolls and takes it back
// outside, so both are drawn whole and the window stays as tall as the track. Its top corners
// follow the window's, so a cell cut by the window's end is cut round. A sideways scroller grows
// down its column unless it is told not to.
const SCROLLER: ViewStyle = {
  flexGrow: 0,
  marginTop: -RING_PAST_TRACK,
  marginBottom: -GLOW_ROOM,
  borderTopLeftRadius: radius.control,
  borderTopRightRadius: radius.control,
};
const SCROLLED: ViewStyle = {
  paddingTop: RING_PAST_TRACK,
  paddingHorizontal: RING_PAST_TRACK,
  paddingBottom: GLOW_ROOM,
};
/** How often the scroller reports where it is, in milliseconds: once a frame. */
const SCROLL_REPORT_MS = 16;
// Within a hairline of an end of the track, the window is at that end.
const AT_END = rule.hairline;
// The cue at an end of the window where the track goes on: a chevron on the window's own surface.
const CUE_MARK: ViewStyle = {
  width: size.icon.small + 2 * space.pip,
  minHeight: size.segmented,
  alignItems: 'center',
  justifyContent: 'center',
};
const CUE_WIDTH = size.icon.small + 2 * space.pip + 2 * TRACK_INSET;
const CUE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  justifyContent: 'center',
  padding: TRACK_INSET,
};
const CUE_START: ViewStyle = {
  left: 0,
  borderTopLeftRadius: radius.control,
  borderBottomLeftRadius: radius.control,
};
const CUE_END: ViewStyle = {
  right: 0,
  borderTopRightRadius: radius.control,
  borderBottomRightRadius: radius.control,
};
// A cue is for a pointer alone: the keys and a screen reader reach every level without it.
const UNREAD = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;
// A cell shown whole stands clear of a cue by its focus ring.
const CUE_ROOM = CUE_WIDTH + RING_ROOM;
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

/** Which ends of the window the track goes on past, scrolled to `at` of the `reach` it can scroll. */
function cutAt(at: number, reach: number): { start: boolean; end: boolean } {
  return { start: at > AT_END, end: at < reach - AT_END };
}

/** True where the cell from `x`, `width` wide, is whole in a window of `room` points scrolled to `at`. */
function showsWhole(x: number, width: number, at: number, room: number, reach: number): boolean {
  const cut = cutAt(at, reach);
  const from = at + (cut.start ? CUE_ROOM : 0);
  const to = at + room - (cut.end ? CUE_ROOM : 0);
  return x >= from && x + width <= to;
}

/**
 * How far the window scrolls to show a cell whole: no further where it already does; else to the
 * end of the track that shows it, where one cue stands and not two; else to the cell's own start.
 */
function offsetToShow(x: number, width: number, at: number, room: number, reach: number): number {
  if (showsWhole(x, width, at, room, reach)) return at;
  if (showsWhole(x, width, 0, room, reach)) return 0;
  if (showsWhole(x, width, reach, room, reach)) return reach;
  return Math.min(reach, Math.max(0, x - CUE_ROOM));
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

type CueProps = {
  /** The end of the window it stands at, and the way its press scrolls. */
  side: 'start' | 'end';
  label: string;
  testID: string;
  onPress: () => void;
};

/** A chevron at an end of the window where levels lie past it; a press scrolls the track that way. */
function Cue({ side, label, testID, onPress }: CueProps): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        CUE,
        side === 'start' ? CUE_START : CUE_END,
        { backgroundColor: theme.color.surface },
      ]}
      {...UNREAD}
    >
      <Pressable
        role="button"
        label={label}
        focusable={false}
        feedback="fill"
        hover="fill"
        radius={CELL_RADIUS}
        testID={testID}
        onPress={onPress}
      >
        <View style={CUE_MARK}>
          <Icon name={side === 'start' ? 'back' : 'chevronRight'} size="small" tone="secondary" />
        </View>
      </Pressable>
    </View>
  );
}

type WindowProps = {
  /** Where the chosen cell lies in the track, once it is known. */
  chosen: Place | undefined;
  /** The window's width. */
  room: number;
  /** How far the track scrolls: what it is wider than the window. */
  reach: number;
  /** The group's name, which a cue takes and no screen reader reads from it. */
  label: string;
  children: ReactNode;
};

/**
 * The switch on a map narrower than its four words: the track scrolls sideways inside a window as
 * wide as the map allows. The window is whole, with the track's corners and shadow; a cue stands at
 * each end the track goes on past; and the chosen cell is brought into view, a cue clear of it.
 */
function Window({ chosen, room, reach, label, children }: WindowProps): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  // Where the cell lies in what the scroller scrolls: the track starts a ring's room in.
  const chosenX = chosen === undefined ? null : chosen.x + RING_PAST_TRACK;
  const chosenWidth = chosen?.width ?? null;
  const view = useRef<{ scroller: ScrollViewInstance | null; scrolled: number; settled: boolean }>({
    scroller: null,
    scrolled: 0,
    settled: false,
  });
  const [cut, setCut] = useState(() =>
    cutAt(
      chosenX === null || chosenWidth === null
        ? 0
        : offsetToShow(chosenX, chosenWidth, 0, room, reach),
      reach,
    ),
  );

  // The window opens on the chosen cell with no scroll to watch. A level chosen later is brought
  // into view by the platform's own scroll, and at once under reduced motion.
  useEffect(() => {
    if (chosenX === null || chosenWidth === null) return;
    const row = view.current;
    const to = offsetToShow(chosenX, chosenWidth, row.scrolled, room, reach);
    if (to !== row.scrolled) {
      row.scroller?.scrollTo({ x: to, animated: row.settled && !reduced });
    }
    row.settled = true;
  }, [chosenX, chosenWidth, room, reach, reduced]);

  const scrollTo = (x: number): void => {
    view.current.scroller?.scrollTo({ x, animated: !reduced });
  };

  return (
    <View
      style={[
        WINDOW,
        { backgroundColor: theme.color.surface, ...elevationStyle(theme.name, 'overlay') },
      ]}
    >
      <ScrollView
        ref={(scroller) => {
          view.current.scroller = scroller;
        }}
        horizontal={true}
        style={SCROLLER}
        contentContainerStyle={SCROLLED}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={SCROLL_REPORT_MS}
        testID={`${TEST_ID}-scroller`}
        onScroll={(event) => {
          const at = event.nativeEvent.contentOffset.x;
          view.current.scrolled = at;
          const next = cutAt(at, reach);
          setCut((before) =>
            before.start === next.start && before.end === next.end ? before : next,
          );
        }}
      >
        {children}
      </ScrollView>
      {cut.start ? (
        <Cue
          side="start"
          label={label}
          testID={`${TEST_ID}-before`}
          onPress={() => {
            scrollTo(0);
          }}
        />
      ) : null}
      {cut.end ? (
        <Cue
          side="end"
          label={label}
          testID={`${TEST_ID}-after`}
          onPress={() => {
            scrollTo(reach);
          }}
        />
      ) : null}
    </View>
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
  // Narrower than that, the track keeps its least width and scrolls sideways in a window.
  const scrolls = least !== null && room !== null && room < least;

  const track = (
    <View
      style={[
        TRACK,
        // In its window the track is drawn on the window's surface and under the window's shadow.
        scrolls
          ? null
          : { backgroundColor: theme.color.surface, ...elevationStyle(theme.name, 'overlay') },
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
        <Window
          chosen={chosenPlace}
          room={room}
          reach={least + 2 * RING_PAST_TRACK - room}
          label={t('explore:map.levelSwitchLabel')}
        >
          {track}
        </Window>
      ) : (
        track
      )}
    </View>
  );
}
