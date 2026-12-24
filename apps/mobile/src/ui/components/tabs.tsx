import type { TFunction } from '@citizenrun/shared';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { JSX, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { playHaptic } from '@/ui/haptic';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { KeyGroup } from './key-group';
import type { KeyGroupKey } from './key-group';
import { countBadgeOverflows } from './count-badge';
import { Pressable } from './pressable';
import { Text } from './text';

export type TabsProps = {
  /** A count of 0 is not drawn; one above 99 is drawn as "99+". */
  tabs: readonly { id: string; label: string; count?: number }[];
  /** The id of the tab whose section is showing. */
  active: string;
  onChange: (id: string) => void;
  /** The accessible name of the row. */
  label: string;
  testID: string;
  /** A tab whose id is a key here takes that test id in place of `<testID>-<id>`. */
  partTestIDs?: Readonly<Record<string, string>>;
};

type Tab = TabsProps['tabs'][number];

// The room a focused tab's ring takes round it. The row gives it inside what it scrolls and takes
// it back outside, so the ring is drawn whole and the first pill still starts on the column's edge.
const RING_ROOM = rule.focus + rule.focusGap;
// A sideways scroller grows down its column unless it is told not to.
const SCROLLER: ViewStyle = { flexGrow: 0, margin: -RING_ROOM };
const ROW: ViewStyle = { flexDirection: 'row', gap: space.x1, padding: RING_ROOM };
const PILL: ViewStyle = {
  minHeight: size.target,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x1,
  paddingHorizontal: space.x3,
  borderRadius: radius.full,
};
// Out of the pill's layout, so a word space takes no room in it.
const WORD_SPACE: ViewStyle = { position: 'absolute' };
const FILL: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.full,
};
/** How often the scroller reports where it is, in milliseconds: once a frame. */
const SCROLL_REPORT_MS = 16;

// The rows that were drawn away while one of their tabs held the focus, by test id. A screen that
// keeps its tabs at the top of each tab's own list draws the row again when the tab changes; the
// row drawn in its place in the same pass takes the focus back, on its active tab.
const leftWithFocus = new Set<string>();

/** The tab a key leads to from the tab at `from`, round from each end to the other; null for any other key. */
function tabFor(key: string, from: number, count: number): number | null {
  if (count === 0) {
    return null;
  }
  switch (key) {
    case 'ArrowRight':
      return (from + 1) % count;
    case 'ArrowLeft':
      return (from - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** What the row knows of itself: where each tab lies along it, how wide its window is and how far it is scrolled. */
type RowView = {
  scroller: ScrollViewInstance | null;
  places: Map<string, { x: number; width: number }>;
  windowWidth: number | null;
  scrolled: number;
};

/** Scrolls the row, at once, so the tab `id` and the room of its ring are wholly in view. */
function showTab(row: RowView, id: string): void {
  const place = row.places.get(id);
  if (place === undefined || row.windowWidth === null) {
    return;
  }
  const start = place.x - RING_ROOM;
  const end = place.x + place.width + RING_ROOM;
  if (start < row.scrolled) {
    row.scroller?.scrollTo({ x: Math.max(0, start), animated: false });
  } else if (end > row.scrolled + row.windowWidth) {
    row.scroller?.scrollTo({ x: end - row.windowWidth, animated: false });
  }
}

/** The test id a tab was given for itself; undefined where it takes the one derived from the row's. */
function ownIdOf(partTestIDs: TabsProps['partTestIDs'], id: string): string | undefined {
  return partTestIDs !== undefined && Object.hasOwn(partTestIDs, id) ? partTestIDs[id] : undefined;
}

type TabCellProps = {
  tab: Tab;
  selected: boolean;
  focusable: boolean;
  target: Ref<ViewInstance>;
  testID: string;
  onPress: () => void;
};

/**
 * A space between a tab's word and its count. Each stands in a box of its own with nothing between
 * them in the page's text, where the word would run into the count and the tab's text would not
 * read as its name does. It draws nothing and no screen reader meets it.
 */
function WordSpace(): JSX.Element {
  return (
    <View style={WORD_SPACE}>
      <Text role="caption" hidden={true}>
        {' '}
      </Text>
    </View>
  );
}

/** One tab: its word, and its count where there is one, in a pill that fills when it is the active one. */
function TabCell({ tab, selected, focusable, target, testID, onPress }: TabCellProps): JSX.Element {
  const theme = useTheme();
  const { t: typed } = useTranslation('common');
  // The typed function takes a count as a number only; the tab's name says it as it is written.
  const t = typed as unknown as TFunction;
  const chosen = useFade(selected);
  // The count as it is written: past the most a badge writes out, the overflow form.
  const count =
    tab.count === undefined || tab.count <= 0
      ? null
      : countBadgeOverflows(tab.count)
        ? t('ui.badge.overflow')
        : String(tab.count);
  const tone = selected ? 'onTintBlue' : 'secondary';
  return (
    <Pressable
      ref={target}
      role="tab"
      label={count === null ? tab.label : t('ui.tabs.withCount', { label: tab.label, count })}
      state={{ selected }}
      focusable={focusable}
      hover="fill"
      feedback="move"
      radius={radius.full}
      testID={testID}
      onPress={onPress}
    >
      {({ swapsFill }) => (
        <View
          style={[
            PILL,
            // Under reduced motion the press shows as a fill (PC6A-21).
            swapsFill ? { backgroundColor: theme.color.pressedBg } : null,
          ]}
        >
          {/* The active fill fades in over the pill and over its hover fill, in place (MO-cut). */}
          <Animated.View
            style={[FILL, { backgroundColor: theme.color.tintBlue }, chosen]}
            pointerEvents="none"
          />
          <Text role="label" tone={tone}>
            {tab.label}
          </Text>
          {count === null ? null : (
            // The word and its count are two parts of the tab's text, as its name says them. The
            // space stands with the count, so a row scrolled part-way shows both or neither.
            <View>
              <WordSpace />
              <Text role="meta" tone={tone} tabular={true}>
                {count}
              </Text>
            </View>
          )}
        </View>
      )}
    </Pressable>
  );
}

/**
 * C-Tabs: the sections of one screen, as words in a row of pills. The active tab stands on a soft
 * blue pill; the others are plain words. The row is a single Tab stop: Left and Right choose the
 * tab before or after, round from each end to the other, and Home and End the first and the last.
 * A row too long for its column scrolls sideways and keeps the active tab wholly in view. The
 * fill fades in place and never travels; tabs never move between screens. A row drawn again while
 * it holds the focus keeps it.
 */
export function Tabs({
  tabs,
  active,
  onChange,
  label,
  testID,
  partTestIDs,
}: TabsProps): JSX.Element {
  const cells = useRef<(ViewInstance | null)[]>([]);
  const row = useRef<RowView>({
    scroller: null,
    places: new Map(),
    windowWidth: null,
    scrolled: 0,
  });
  // The one tab in the Tab order: the active one, or the first where none is.
  const stop = Math.max(
    tabs.findIndex((tab) => tab.id === active),
    0,
  );

  useEffect(() => {
    showTab(row.current, active);
  }, [active]);
  // True while one of the row's tabs holds the focus.
  const holdsFocus = useRef(false);
  const stopCell = useRef(stop);
  useLayoutEffect(() => {
    stopCell.current = stop;
  }, [stop]);
  useLayoutEffect(() => {
    if (leftWithFocus.delete(testID)) {
      cells.current[stopCell.current]?.focus();
    }
    return () => {
      if (!holdsFocus.current) {
        return;
      }
      leftWithFocus.add(testID);
      // Only a row drawn in the same pass takes the focus back: one drawn later starts without it.
      queueMicrotask(() => {
        leftWithFocus.delete(testID);
      });
    };
  }, [testID]);

  const onKeyDown = (event: KeyGroupKey): void => {
    const index = tabFor(event.key, stop, tabs.length);
    const next = index === null ? undefined : tabs[index];
    if (index === null || next === undefined) {
      return;
    }
    event.preventDefault();
    if (next.id !== active) {
      onChange(next.id);
    }
    cells.current[index]?.focus();
  };

  return (
    <ScrollView
      ref={(scroller) => {
        row.current.scroller = scroller;
      }}
      horizontal={true}
      showsHorizontalScrollIndicator={false}
      scrollEventThrottle={SCROLL_REPORT_MS}
      style={SCROLLER}
      onLayout={(event) => {
        row.current.windowWidth = event.nativeEvent.layout.width;
        showTab(row.current, active);
      }}
      onScroll={(event) => {
        row.current.scrolled = event.nativeEvent.contentOffset.x;
      }}
    >
      <KeyGroup role="tablist" accessibilityLabel={label} testID={testID} onKeyDown={onKeyDown}>
        <View
          style={ROW}
          onFocus={() => {
            holdsFocus.current = true;
          }}
          onBlur={() => {
            holdsFocus.current = false;
          }}
        >
          {tabs.map((tab, index) => (
            <View
              key={tab.id}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                row.current.places.set(tab.id, { x, width });
                if (tab.id === active) {
                  showTab(row.current, active);
                }
              }}
            >
              <TabCell
                tab={tab}
                selected={tab.id === active}
                focusable={index === stop}
                target={(cell) => {
                  cells.current[index] = cell;
                }}
                testID={ownIdOf(partTestIDs, tab.id) ?? `${testID}-${tab.id}`}
                onPress={() => {
                  // The active tab is already showing: a press on it changes nothing.
                  if (tab.id === active) {
                    return;
                  }
                  playHaptic('selection');
                  onChange(tab.id);
                }}
              />
            </View>
          ))}
        </View>
      </KeyGroup>
    </ScrollView>
  );
}
