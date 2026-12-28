// MAP-level-switch: the level of Explore as radios on one bar (D-1142): All, then the five levels of
// government. Each cell shows its glyph on its tint and its word, so a level is told by its shape and
// its word as well as its color. The chosen cell takes the level's tint, the ink of the words and the
// checked state; All, which is no level, takes the neutral ground.
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';

import { EdgeFade } from '@/ui/components/edge-fade';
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
   * and the cells share the map's width; where large text needs more, the row scrolls sideways and
   * fades out at an end that holds more.
   */
  beside: boolean;
  onLevelChange: (level: MapLevel | null) => void;
};

const TEST_ID = 'explore.level';
const BAR_INSET = space.x1 - rule.hairline;
const CELL_RADIUS = radius.control - BAR_INSET;
/** How far the row of words side by side can be pressed over and under the bar it is drawn in. */
const REACH = (size.target - size.segmented) / 2 - BAR_INSET;
const BAR: ViewStyle = { maxWidth: '100%', borderRadius: radius.control, overflow: 'hidden' };
const BAR_BESIDE: ViewStyle = { ...BAR, alignSelf: 'flex-start', marginVertical: -REACH };
const BAR_UNDER: ViewStyle = { ...BAR, width: '100%' };
const RAISED: ViewStyle = { maxWidth: '100%', borderRadius: radius.control };
const ROW: ViewStyle = { flexDirection: 'row', columnGap: space.pip, padding: BAR_INSET };
const ROW_BESIDE: ViewStyle = { ...ROW, paddingVertical: BAR_INSET + REACH };
// Shorter than the map's width, the row fills it and its cells share what is left.
const ROW_UNDER: ViewStyle = { ...ROW, minWidth: '100%', columnGap: 0 };
/** How often the row says where it is while it is scrolled. */
const SCROLL_REPORT_MS = 16;
const SCROLLER: ViewStyle = { flexGrow: 0 };
/** The room beside the first and the last word: with no more than this out of sight, no word is cut. */
const WORD_ROOM = space.x2;
/** The part of the row's window one press of an end's arrow moves it by, as in C-ChipRow. */
const STEP_SHARE = 0.75;
const END_WIDTH = size.target;
const END: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: END_WIDTH,
  justifyContent: 'center',
};
const END_FADE: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
/** Where the fade has become the bar's ground: the arrow stands on the rest. */
const FADE_SHARE = space.x4 / END_WIDTH;
// Not stretched over the end: a swipe that starts beside the arrow scrolls the row under it.
const END_AFTER: ViewStyle = { ...END, right: 0, alignItems: 'flex-end' };
const END_BEFORE: ViewStyle = { ...END, left: 0, alignItems: 'flex-start' };
const ARROW: ViewStyle = {
  height: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x1,
};
const SHARE: ViewStyle = { flexGrow: 1 };
const CELL: ViewStyle = {
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: CELL_RADIUS,
};
const CELL_BESIDE: ViewStyle = {
  ...CELL,
  flexDirection: 'row',
  gap: space.x1 + space.pip,
  minHeight: size.segmented,
  paddingHorizontal: space.x2,
};
const CELL_UNDER: ViewStyle = {
  ...CELL,
  gap: space.pip,
  minWidth: size.target,
  minHeight: size.target,
  paddingVertical: space.pip,
  paddingHorizontal: space.x1,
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

/**
 * The end of a row that goes on out of sight: it fades into the bar, and an arrow says so where the
 * gap between two words falls on the fade. The arrow is for a pointer alone: a keyboard and a screen
 * reader reach every level through the group.
 */
function RowEnd({ side, onPress }: { side: 'before' | 'after'; onPress: () => void }): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const after = side === 'after';
  return (
    <View
      style={after ? END_AFTER : END_BEFORE}
      pointerEvents="box-none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <EdgeFade side={side} ground={theme.color.surface} solidFrom={FADE_SHARE} style={END_FADE} />
      <Pressable
        role="button"
        label={t('explore:map.levelSwitchLabel')}
        focusable={false}
        radius={CELL_RADIUS}
        testID={`${TEST_ID}-${side}`}
        onPress={onPress}
      >
        <View style={ARROW}>
          <Icon name={after ? 'chevronRight' : 'back'} size="small" tone="secondary" />
        </View>
      </Pressable>
    </View>
  );
}

/** The scroll offset that shows a cell whole and clear of the ends' fades; the one it stands at when it already does. */
export function offsetShowing(cell: Span, offset: number, room: number): number {
  const start = Math.max(0, cell.x - END_WIDTH);
  if (start < offset) return start;
  const end = cell.x + cell.width + END_WIDTH;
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
  // Where the row stands: how far it is scrolled, how wide its window is and how wide all cells are.
  const row = useRef({ offset: 0, room: 0, content: 0 });
  /** How far the row can be scrolled at most. */
  const [beyond, setBeyond] = useState(0);
  const [hidden, setHidden] = useState({ before: false, after: false });
  const [spans, setSpans] = useState<Readonly<Partial<Record<MapPicture, Span>>>>({});
  const light = theme.name === 'light';
  const chosenId = pictureOf(level);
  const choices: readonly MapPicture[] = ['all', ...levels];
  const stop = Math.max(choices.indexOf(chosenId), 0);

  /** Takes what a layout or a scroll says, and at which ends a word is then out of sight or cut. */
  const place = (change: Partial<typeof row.current>): void => {
    Object.assign(row.current, change);
    const { offset, room, content } = row.current;
    const most = room === 0 ? 0 : Math.max(0, content - room);
    const next = { before: Math.min(offset, most) > WORD_ROOM, after: most - offset > WORD_ROOM };
    setBeyond(most);
    setHidden((was) => (was.before === next.before && was.after === next.after ? was : next));
  };

  // Where the row is wider than its room, the chosen cell is in view.
  const span = spans[chosenId];
  useEffect(() => {
    if (span === undefined || beyond === 0) return;
    const { offset, room } = row.current;
    const to = Math.min(beyond, offsetShowing(span, offset, room));
    if (to !== offset) scroll.current?.scrollTo({ x: to, animated: !reduced });
  }, [span, beyond, reduced]);

  const move = (direction: 1 | -1): void => {
    const { offset, room } = row.current;
    const to = offset + direction * room * STEP_SHARE;
    scroll.current?.scrollTo({ x: Math.min(beyond, Math.max(0, to)), animated: !reduced });
  };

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
          testID={`${TEST_ID}-row`}
          onScroll={(event) => {
            place({ offset: event.nativeEvent.contentOffset.x });
          }}
          onContentSizeChange={(width) => {
            place({ content: width });
          }}
          onLayout={(event) => {
            place({ room: event.nativeEvent.layout.width });
          }}
          contentContainerStyle={beside ? ROW_BESIDE : ROW_UNDER}
        >
          {choices.map((id, index) => {
            const chosen = id === chosenId;
            const word = id === 'all' ? t('explore:map.levelAll') : wordOf(id);
            const tone = id === 'all' ? null : levelColor[id];
            const fill = tone === null ? theme.color.well : light ? tone.tintLight : tone.tintDark;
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
                      chosen ? { backgroundColor: fill } : null,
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
        {hidden.before ? (
          <RowEnd
            side="before"
            onPress={() => {
              move(-1);
            }}
          />
        ) : null}
        {hidden.after ? (
          <RowEnd
            side="after"
            onPress={() => {
              move(1);
            }}
          />
        ) : null}
      </View>
    </View>
  );
}
