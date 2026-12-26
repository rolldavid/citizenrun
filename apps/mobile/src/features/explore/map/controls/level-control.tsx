// MAP-level-switch: the level of Explore as radios on one bar (D-1142): All, then the five levels of
// government. Each cell shows its glyph on its tint and its word, so a level is told by its shape and
// its word as well as its color. The chosen cell takes the level's tint, an outline in the level's
// color and the checked state; All, which is no level, takes the neutral ones.
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { LevelMark } from '@/ui/components/level-mark';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { useReducedMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { level as levelColor, radius, rule, size, space } from '@/ui/tokens';

import { pictureOf } from '../layer-ids';
import type { MapLevel, MapPicture } from '../layer-ids';
import { useLevelWord } from '../level-words';

export type LevelControlProps = {
  /** The chosen level; null for All. */
  level: MapLevel | null;
  /** The levels this tile version draws, in the order of LEVEL_ORDER. */
  levels: readonly MapLevel[];
  /**
   * True on a map with room for the words beside the glyphs. False: each word stands under its glyph
   * and the cells share the map's width; where large text needs more, the row scrolls sideways.
   */
  beside: boolean;
  onLevelChange: (level: MapLevel | null) => void;
};

const TEST_ID = 'explore.level';
const BAR_INSET = space.x1 - rule.hairline;
const CELL_RADIUS = radius.control - BAR_INSET;
const BAR: ViewStyle = { maxWidth: '100%', borderRadius: radius.control, overflow: 'hidden' };
const BAR_BESIDE: ViewStyle = { ...BAR, alignSelf: 'flex-start' };
const BAR_UNDER: ViewStyle = { ...BAR, width: '100%' };
const RAISED: ViewStyle = { maxWidth: '100%', borderRadius: radius.control };
const ROW: ViewStyle = { flexDirection: 'row', columnGap: space.pip, padding: BAR_INSET };
// Shorter than the map's width, the row fills it and its cells share what is left.
const ROW_UNDER: ViewStyle = { ...ROW, minWidth: '100%', columnGap: 0 };
/** How often the row says where it is while it is scrolled. */
const SCROLL_REPORT_MS = 16;
const SCROLLER: ViewStyle = { flexGrow: 0 };
const SHARE: ViewStyle = { flexGrow: 1 };
const CELL: ViewStyle = {
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: CELL_RADIUS,
  borderWidth: rule.control,
};
const CELL_BESIDE: ViewStyle = {
  ...CELL,
  flexDirection: 'row',
  gap: space.x1 + space.pip,
  minHeight: size.segmented,
  paddingHorizontal: space.x2 - rule.control,
};
const CELL_UNDER: ViewStyle = {
  ...CELL,
  gap: space.pip,
  minWidth: size.target,
  minHeight: size.target,
  paddingVertical: space.pip,
  paddingHorizontal: space.pip,
};
const ALL_TILE: ViewStyle = {
  width: size.levelMark.row,
  height: size.levelMark.row,
  alignItems: 'center',
  justifyContent: 'center',
};

function stepOf(key: string): 1 | -1 | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return 1;
    case 'ArrowLeft':
    case 'ArrowUp':
      return -1;
    default:
      return null;
  }
}

type Span = { x: number; width: number };

/** The scroll offset that shows a cell whole; the offset it stands at when it already does. */
export function offsetShowing(cell: Span, offset: number, room: number): number {
  if (cell.x - BAR_INSET < offset) return Math.max(0, cell.x - BAR_INSET);
  const end = cell.x + cell.width + BAR_INSET;
  return end > offset + room ? end - room : offset;
}

export function LevelControl({
  level,
  levels,
  beside,
  onLevelChange,
}: LevelControlProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const wordOf = useLevelWord();
  const reduced = useReducedMotion();
  const cells = useRef<(ViewInstance | null)[]>([]);
  const scroll = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const [room, setRoom] = useState(0);
  const [spans, setSpans] = useState<Readonly<Partial<Record<MapPicture, Span>>>>({});
  const light = theme.name === 'light';
  const chosenId = pictureOf(level);
  const choices: readonly MapPicture[] = ['all', ...levels];
  const stop = Math.max(choices.indexOf(chosenId), 0);

  // Where the row is wider than its room, the chosen cell is in view.
  const span = spans[chosenId];
  useEffect(() => {
    if (span === undefined || room === 0) return;
    const to = offsetShowing(span, offset.current, room);
    if (to === offset.current) return;
    offset.current = to;
    scroll.current?.scrollTo({ x: to, animated: !reduced });
  }, [span, room, reduced]);

  const choose = (id: MapPicture): void => {
    onLevelChange(id === 'all' ? null : id);
  };

  return (
    // The shadow is the box's outside the one that cuts the scrolled row at its corners.
    <View
      style={[
        RAISED,
        beside ? null : BAR_UNDER,
        { backgroundColor: theme.color.surface, overflow: 'visible' },
        elevationStyle(theme.name, 'card'),
      ]}
    >
      <View
        role="radiogroup"
        aria-label={t('explore:map.levelSwitchLabel')}
        testID={TEST_ID}
        style={beside ? BAR_BESIDE : BAR_UNDER}
        onKeyDown={(event) => {
          const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
          // A key held with Alt, Ctrl or the command key is a shortcut of the browser or the system.
          if (altKey || ctrlKey || metaKey) return;
          const step = stepOf(key);
          if (step === null) return;
          event.preventDefault();
          const index = stop + step;
          const next = choices[index];
          if (next === undefined) return;
          playHaptic('selection');
          choose(next);
          cells.current[index]?.focus();
        }}
      >
        <ScrollView
          ref={scroll}
          horizontal={true}
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={SCROLL_REPORT_MS}
          style={SCROLLER}
          onScroll={(event) => {
            offset.current = event.nativeEvent.contentOffset.x;
          }}
          onLayout={(event) => {
            setRoom(event.nativeEvent.layout.width);
          }}
          contentContainerStyle={beside ? ROW : ROW_UNDER}
        >
          {choices.map((id, index) => {
            const chosen = id === chosenId;
            const word = id === 'all' ? t('explore:map.levelAll') : wordOf(id);
            const tone = id === 'all' ? null : levelColor[id];
            const fill = tone === null ? theme.color.well : light ? tone.tintLight : tone.tintDark;
            const outline = tone === null ? theme.color.text : light ? tone.light : tone.dark;
            return (
              <View
                key={id}
                style={beside ? null : SHARE}
                onLayout={(event) => {
                  const { x, width } = event.nativeEvent.layout;
                  setSpans((before) =>
                    before[id]?.x === x && before[id].width === width
                      ? before
                      : { ...before, [id]: { x, width } },
                  );
                }}
              >
                <Pressable
                  ref={(cell) => {
                    cells.current[index] = cell;
                  }}
                  role="radio"
                  label={word}
                  state={{ checked: chosen }}
                  focusable={index === stop}
                  radius={CELL_RADIUS}
                  drawn={{ width: size.target, height: beside ? size.segmented : size.target }}
                  testID={`${TEST_ID}-${id}`}
                  {...(chosen
                    ? { feedback: 'none' as const }
                    : {
                        feedback: 'fill' as const,
                        hover: 'fill' as const,
                        haptic: 'selection' as const,
                        onPress: () => {
                          choose(id);
                        },
                      })}
                >
                  <View
                    style={[
                      beside ? CELL_BESIDE : CELL_UNDER,
                      chosen
                        ? { backgroundColor: fill, borderColor: outline }
                        : { borderColor: 'transparent' },
                    ]}
                  >
                    {id === 'all' ? (
                      <View style={ALL_TILE}>
                        <Icon name="layers" size="small" />
                      </View>
                    ) : (
                      <LevelMark level={id} size="row" />
                    )}
                    <Text
                      role={beside ? 'label' : 'meta'}
                      tone={chosen ? 'primary' : 'secondary'}
                      hidden={true}
                    >
                      {word}
                    </Text>
                  </View>
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}
