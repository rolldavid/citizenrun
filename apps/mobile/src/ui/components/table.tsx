import { isValidElement, useEffect, useRef, useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { BlurEvent, KeyDownEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { isWorkletFunction } from 'react-native-worklets';

import type { DisplayValue } from '@/ui/display-value';
import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { useShortcut } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { useLargerText } from './crowded-beside';
import { GroupCard } from './group-card';
import { Pressable } from './pressable';
import { Tag } from './tag';
import { Text } from './text';
import { WordSpace } from './word-space';

export type TableProps = {
  /** Repeat labels beside values when a short public table would otherwise scroll sideways. */
  reflow?: boolean;
  /**
   * With `reflow`: how wide the page expects the table to be, so its first drawing has the layout it
   * keeps. Its own box counts as soon as it is measured.
   */
  expectedWidth?: number;
  /** Optional action cue for rows that open as a whole in the narrow layout. */
  reflowIndicator?: ReactElement;
  columns: readonly {
    id: string;
    header: string;
    /** Default 'start'. */
    align?: 'start' | 'end';
    /** Right-aligned, with fixed-width digits. */
    numeric?: boolean;
    /** Keep a short identifier together even when the table is stacked. */
    singleLine?: boolean;
    /** In points; without it the column shares the room the others leave. */
    width?: number;
  }[];
  rows: readonly {
    id: string;
    /**
     * By column id: a value the table draws, or an element drawn as given. Null: a value nobody
     * knows that the page says so of beside the table, so the row leaves it out.
     */
    cells: Readonly<Record<string, DisplayValue | ReactElement | null>>;
    onPress?: () => void;
    href?: string;
  }[];
  /** Names the table for a screen reader. */
  caption: string;
  /** Drawn under the header when there are no rows. */
  empty?: ReactElement;
  /**
   * With it, J and K move focus through the rows that open something. A screen passes null while
   * it is not the one in front, and the table then holds no key.
   */
  keyboard?: {
    /** The translated description of J. */
    nextLabel: string;
    /** The translated description of K. */
    previousLabel: string;
    /** A row took focus, from the keyboard or a pointer, or focus left the table's rows. */
    onFocusedRowChange: (rowId: string | null) => void;
  } | null;
  testID: string;
};

type Column = TableProps['columns'][number];
type Row = TableProps['rows'][number];

/** What only the web reads of a cell that spans columns; React Native's own types leave it out. */
type WebSpanProps = { 'aria-colspan'?: number };

// The rows are a column inside the sideways scroller, at least as wide as the table's own box.
const CONTENT: ViewStyle = { flexDirection: 'column', minWidth: '100%' };
const LINE: ViewStyle = {
  flexDirection: 'row',
  minHeight: size.listRowCompact,
};
// The row of column heads while it is the keyboard's stop: the ring is drawn round the card, so
// the row shows no outline of its own.
const HEAD_STOP: ViewStyle = { ...LINE, outlineStyle: 'solid', outlineWidth: 0 };
// The table is one card: its rows are cut to the card's corners.
const CARD: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };
const EMPTY: ViewStyle = { padding: space.cardPadding };
const CELL: ViewStyle = { justifyContent: 'center', paddingHorizontal: space.x2 };
// With larger text the words of a cell wrap and its row grows: the words keep room above and
// below them, so two lines never touch the rows on either side.
const CELL_WRAPS: ViewStyle = { paddingVertical: space.x1 };
// A column head wraps at any text size. Its first and last lines stand clear of the card's corners,
// which would cut the first letter of a head that fills its row.
const HEAD_WRAPS: ViewStyle = { paddingVertical: space.x2 };
// A column with no width of its own shares the room the others leave, and is never narrower than
// two targets and the room between them. The width is what the row is measured with before the
// room is shared, so a cell's own content never widens the table.
const NARROWEST = size.target * 2 + space.x2;
const SHARED: ViewStyle = { flexGrow: 1, flexBasis: 0, width: NARROWEST, minWidth: NARROWEST };
// The first and the last column are wider by this much, so words stand clear of the card's edges.
const EDGE = space.x2;
// The first column stays while the others pass under it.
const HELD: ViewStyle = { zIndex: z.sticky };
// The row with focus stands over its neighbours, so its ring is not drawn under their first cells.
const RAISED: ViewStyle = { zIndex: z.sticky };
// The room the last row's focus ring takes under the table.
const RING_ROOM: ViewStyle = { paddingBottom: rule.focus + rule.focusGap };
// The last row's ring lies in the card's own corners, that room further in: they would cut a squarer one.
const LAST_CORNER = radius.card - (rule.focus + rule.focusGap);
const START: ViewStyle = { alignItems: 'flex-start' };
const END: ViewStyle = { alignItems: 'flex-end' };
const CARDS: ViewStyle = { gap: space.x3 };
// A card that opens something keeps room for the mark at its right edge.
const CARD_OPENS: ViewStyle = { ...CARDS, paddingRight: space.x8 };
const INDICATOR: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: space.cardPadding,
  justifyContent: 'center',
};
const FIELD: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x3,
  rowGap: space.x1,
};
const FIELD_NAME: ViewStyle = { width: NARROWEST };
const FIELD_VALUE: ViewStyle = { flexGrow: 1, flexBasis: NARROWEST, minWidth: 0 };
// The bar of the row with keyboard focus: at the row's left edge, taking no room.
const FOCUS_BAR: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: 0,
  width: rule.active,
};

/**
 * What the focus moves to as it leaves a row. The web's blur names it; a phone's does not, and
 * there a move from one row to the next is heard as leaving the first and then taking the second.
 */
function nextFocusOf(event: BlurEvent): unknown {
  const native: unknown = event.nativeEvent;
  return typeof native === 'object' && native !== null && 'relatedTarget' in native
    ? native.relatedTarget
    : null;
}

function endAligned(column: Column): boolean {
  return column.numeric === true || column.align === 'end';
}

function boxOf(
  column: Column,
  wraps: boolean,
  head: boolean,
  edge: { first: boolean; last: boolean },
): ViewStyle {
  const more = (edge.first ? EDGE : 0) + (edge.last ? EDGE : 0);
  return {
    ...CELL,
    ...(edge.first ? { paddingLeft: space.x2 + EDGE } : {}),
    ...(edge.last ? { paddingRight: space.x2 + EDGE } : {}),
    ...(head ? HEAD_WRAPS : wraps ? CELL_WRAPS : {}),
    ...(column.width === undefined
      ? { ...SHARED, width: NARROWEST + more, minWidth: NARROWEST + more }
      : { width: column.width + more }),
    ...(endAligned(column) ? END : START),
  };
}

/** A value as the table words it: "about" before an estimate, and null for one nobody knows. */
function wordsOf(value: DisplayValue, about: (value: string) => string): string | null {
  return value.text === null ? null : value.about ? about(value.text) : value.text;
}

/**
 * C-Table: results history and every admin table. One card with eyebrow column heads and no lines,
 * every other row on the ground of the page, numbers right-aligned in fixed-width digits, and the unknown tag where a value is not
 * known. When the columns do not fit, the table scrolls sideways inside its own box and its
 * first column stays. A cell is one line, cut at its column's edge; with larger text its words
 * wrap and the row grows, so no value is cut. A row that opens something is one target; Up and
 * Down move focus between such rows, and the focused row shows a bar at its left edge. In a table
 * that scrolls sideways and has no such row, the row of column heads is a stop for the keyboard,
 * whose arrow keys then bring every column into view; the focus ring stands round the card.
 *
 * With `keyboard`, J and K move the row focus from anywhere on the screen, and the screen is told
 * which row has it. Enter stays the focused row's own press.
 */
export function Table({
  columns,
  rows,
  caption,
  empty,
  keyboard = null,
  testID,
  reflow = false,
  expectedWidth = 0,
  reflowIndicator,
}: TableProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const targets = useRef(new Map<string, ViewInstance>());
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  // How wide the scroller's own box is, and how wide the rows inside it are.
  const [boxWidth, setBoxWidth] = useState(0);
  const [rowsWidth, setRowsWidth] = useState(0);
  const [headFocused, setHeadFocused] = useState(false);
  const required = columns.reduce((width, column) => width + (column.width ?? NARROWEST), 2 * EDGE);
  const room = boxWidth > 0 ? boxWidth : expectedWidth;
  const stacked = reflow && rows.length > 0 && room > 0 && room < required;
  // A column keeps its width at any text size, so larger text needs a second line in it.
  const larger = useLargerText();

  // The sideways offset moves the first column back by as much, on the UI thread (DS-motion).
  const offset = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler(
    (event) => {
      'worklet';
      offset.value = event.contentOffset.x;
    },
    [offset],
  );
  const hold = (): ViewStyle => {
    'worklet';
    return { transform: [{ translateX: offset.value }] };
  };
  // The worklets plugin lists what a worklet reads; without it the array is how the library knows.
  const held = useAnimatedStyle(hold, isWorkletFunction(hold) ? undefined : [offset]);

  const about = (value: string): string => t('aboutValue', { value });
  const opens = rows.filter((row) => row.onPress !== undefined || row.href !== undefined);
  // A row that left the table while it had focus took the focus with it, and no blur tells of it.
  if (focusedRow !== null && !opens.some((row) => row.id === focusedRow)) {
    setFocusedRow(null);
  }

  const onRowFocus = (rowId: string): void => {
    setFocusedRow(rowId);
  };
  const onRowBlur = (rowId: string, event: BlurEvent): void => {
    // Focus that moves to another row of this table ends on that row, and never leaves the table.
    const next = nextFocusOf(event);
    for (const target of targets.current.values()) {
      if (target === next) {
        return;
      }
    }
    setFocusedRow((current) => (current === rowId ? null : current));
  };

  // The screen hears of the row with focus once per change, and of the row that has it now when
  // it starts to listen.
  const onFocusedRowChange = keyboard?.onFocusedRowChange;
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (onFocusedRowChange === undefined || told.current === focusedRow) {
      return;
    }
    told.current = focusedRow;
    onFocusedRowChange(focusedRow);
  }, [focusedRow, onFocusedRowChange]);

  /** J and K: the first row that opens something when none has focus, else the one after or before. */
  const focusRow = (step: 1 | -1): void => {
    const index = opens.findIndex((row) => row.id === focusedRow);
    const next = index === -1 ? opens[0] : opens[index + step];
    if (next !== undefined) {
      targets.current.get(next.id)?.focus();
    }
  };
  // Enter is the focused row's own press, so it is no shortcut: one here would open the row twice.
  const keys = keyboard !== null && opens.length > 0;
  useShortcut(
    {
      key: 'j',
      description: keyboard?.nextLabel ?? '',
      handler: () => {
        focusRow(1);
      },
    },
    keys,
  );
  useShortcut(
    {
      key: 'k',
      description: keyboard?.previousLabel ?? '',
      handler: () => {
        focusRow(-1);
      },
    },
    keys,
  );
  // The columns do not fit and no row takes focus: the row of column heads takes it, so the
  // keyboard has a place inside the scroller to scroll it from. The scroller itself is no stop: a
  // table holds rows, and a focusable box between the two would not be one.
  const keyboardStop = opens.length === 0 && Math.round(rowsWidth) > Math.round(boxWidth);
  const ringed = keyboardStop && headFocused;

  /** Up and Down move focus to the next or the previous row that opens something. */
  const onRowKeyDown = (rowId: string, event: KeyDownEvent): void => {
    const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
    if (altKey || ctrlKey || metaKey || (key !== 'ArrowDown' && key !== 'ArrowUp')) {
      return;
    }
    // The key moves the focus, not the page.
    event.preventDefault();
    const index = opens.findIndex((row) => row.id === rowId);
    const next = opens[key === 'ArrowDown' ? index + 1 : index - 1];
    if (index === -1 || next === undefined) {
      return;
    }
    targets.current.get(next.id)?.focus();
  };

  /** The cells of one line; `ground` is what the first column hides the others with. */
  const cellsOf = (
    draw: (column: Column) => ReactNode,
    ground: string,
    role: 'cell' | 'columnheader' | null,
    bar: boolean,
  ): ReactNode =>
    columns.map((column, index) => {
      const content = draw(column);
      const edge = { first: index === 0, last: index === columns.length - 1 };
      if (index > 0) {
        return (
          <View
            key={column.id}
            role={role ?? undefined}
            style={boxOf(
              column,
              larger && column.singleLine !== true,
              role === 'columnheader',
              edge,
            )}
          >
            {/* In a row that is one target, a space keeps its text reading as its name does. */}
            {role === null ? <WordSpace /> : null}
            {content}
          </View>
        );
      }
      return (
        <Animated.View
          key={column.id}
          role={role ?? undefined}
          style={[
            boxOf(column, larger && column.singleLine !== true, role === 'columnheader', edge),
            HELD,
            { backgroundColor: ground },
            held,
          ]}
        >
          {bar ? <View style={[FOCUS_BAR, { backgroundColor: theme.color.text }]} /> : null}
          {content}
        </Animated.View>
      );
    });

  // A column head wraps in a narrow column: it is never cut.
  const headOf = (column: Column): ReactNode => (
    <Text role="eyebrow" align={endAligned(column) ? 'end' : 'start'}>
      {column.header}
    </Text>
  );

  const valueOf = (row: Row, column: Column): ReactNode => {
    const cell = row.cells[column.id];
    if (isValidElement(cell)) {
      return cell;
    }
    if (cell === null) {
      return null;
    }
    // A cell the row does not give is a value nobody knows.
    const words = cell === undefined ? null : wordsOf(cell, about);
    return words === null ? (
      <Tag variant="unknown" />
    ) : (
      <Text
        role="body"
        {...((stacked || larger) && !column.singleLine ? {} : { numberOfLines: 1 })}
        tabular={column.numeric === true}
        align={!stacked && endAligned(column) ? 'end' : 'start'}
      >
        {words}
      </Text>
    );
  };

  /**
   * What a row that opens something says: the words of its cells in the order they are drawn, so
   * its name holds all the row prints. Empty where a cell is an element, whose words only the page
   * knows: the row is then named by what it holds.
   */
  const nameOf = (row: Row): string => {
    if (columns.some((column) => isValidElement(row.cells[column.id]))) {
      return '';
    }
    return columns
      .filter((column) => row.cells[column.id] !== null)
      .map((column) => {
        const cell = row.cells[column.id];
        return (
          (cell == null || isValidElement(cell) ? null : wordsOf(cell, about)) ?? t('notKnownYet')
        );
      })
      .filter((words) => words !== '')
      .join(', ');
  };

  // A stacked row has no line for a value it leaves out.
  const columnsOf = (row: Row): Column[] =>
    columns.filter((column) => row.cells[column.id] !== null);

  if (stacked) {
    return (
      <View
        role="region"
        aria-label={caption}
        testID={testID}
        style={CARDS}
        onLayout={(event) => {
          setBoxWidth(event.nativeEvent.layout.width);
        }}
      >
        {rows.map((row) => {
          const rowId = `${testID}-${row.id}`;
          const opensRow = row.onPress !== undefined || row.href !== undefined;
          const content = (
            <GroupCard>
              <View style={opensRow ? CARD_OPENS : CARDS}>
                {columnsOf(row).map((column, index) => (
                  <View key={column.id} style={FIELD}>
                    <View style={FIELD_NAME}>
                      <Text role="eyebrow" tone={index === 0 ? 'brand' : 'secondary'}>
                        {column.header}
                      </Text>
                    </View>
                    <View style={FIELD_VALUE}>{valueOf(row, column)}</View>
                  </View>
                ))}
              </View>
              {opensRow && reflowIndicator !== undefined ? (
                // It belongs to the card, not to one of its lines: the whole card opens.
                <View style={INDICATOR}>{reflowIndicator}</View>
              ) : null}
            </GroupCard>
          );
          if (!opensRow)
            return (
              <View key={row.id} testID={rowId}>
                {content}
              </View>
            );
          return (
            <View
              key={row.id}
              onFocus={() => {
                onRowFocus(row.id);
              }}
              onBlur={(event) => {
                onRowBlur(row.id, event);
              }}
              onKeyDown={(event) => {
                onRowKeyDown(row.id, event);
              }}
            >
              <Pressable
                ref={(target) => {
                  if (target === null) targets.current.delete(row.id);
                  else targets.current.set(row.id, target);
                }}
                role={row.href === undefined ? 'button' : 'link'}
                {...(row.href === undefined ? {} : { href: row.href })}
                {...(row.onPress === undefined ? {} : { onPress: row.onPress })}
                label=""
                radius={radius.card}
                testID={rowId}
              >
                {content}
              </Pressable>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View
      role="table"
      aria-label={caption}
      style={[
        CARD,
        elevationStyle(theme.name, 'card'),
        { backgroundColor: theme.color.surface },
        ringed ? focusRingStyle(theme, radius.card) : null,
      ]}
      testID={testID}
    >
      <Animated.ScrollView
        horizontal={true}
        onScroll={onScroll}
        onLayout={(event) => {
          setBoxWidth(event.nativeEvent.layout.width);
        }}
        onContentSizeChange={(width) => {
          setRowsWidth(width);
        }}
        contentContainerStyle={opens.length === 0 ? CONTENT : [CONTENT, RING_ROOM]}
        showsHorizontalScrollIndicator={false}
      >
        <View
          role="row"
          style={keyboardStop ? HEAD_STOP : LINE}
          {...(keyboardStop
            ? {
                tabIndex: 0 as const,
                onFocus: () => {
                  setHeadFocused(true);
                },
                onBlur: () => {
                  setHeadFocused(false);
                },
              }
            : {})}
        >
          {cellsOf(headOf, theme.color.surface, 'columnheader', false)}
        </View>
        {rows.length === 0 ? null : (
          <View role="rowgroup">
            {rows.map((row, place) => {
              const rowId = `${testID}-${row.id}`;
              // No lines: every other row stands on the page's ground inside the card.
              const ground = place % 2 === 0 ? theme.color.bg : theme.color.surface;
              if (row.onPress === undefined && row.href === undefined) {
                return (
                  <View
                    key={row.id}
                    role="row"
                    style={[LINE, { backgroundColor: ground }]}
                    testID={rowId}
                  >
                    {cellsOf((column) => valueOf(row, column), ground, 'cell', false)}
                  </View>
                );
              }
              // A row that opens something is one target inside one cell as wide as the table.
              const span: WebSpanProps = { 'aria-colspan': columns.length };
              const corner = place === rows.length - 1 ? LAST_CORNER : radius.small;
              return (
                <View
                  key={row.id}
                  role="row"
                  style={focusedRow === row.id ? RAISED : null}
                  onFocus={() => {
                    onRowFocus(row.id);
                  }}
                  onBlur={(event) => {
                    onRowBlur(row.id, event);
                  }}
                  onKeyDown={(event) => {
                    onRowKeyDown(row.id, event);
                  }}
                >
                  <View role="cell" {...span}>
                    <Pressable
                      ref={(target) => {
                        if (target === null) {
                          targets.current.delete(row.id);
                        } else {
                          targets.current.set(row.id, target);
                        }
                      }}
                      role={row.href === undefined ? 'button' : 'link'}
                      {...(row.href === undefined ? {} : { href: row.href })}
                      {...(row.onPress === undefined ? {} : { onPress: row.onPress })}
                      label={nameOf(row)}
                      hover="fill"
                      feedback="fill"
                      // The row fills from edge to edge of the card, which cuts it to its corners.
                      // Its ring stands inside it: the card would cut one drawn round it.
                      radius={corner}
                      ringInside={true}
                      testID={rowId}
                    >
                      {({ hovered, pressed, focused }) => {
                        // The whole line stands on its ground, not the held column alone.
                        const under = hovered || pressed ? theme.color.hoverBg : ground;
                        return (
                          <View
                            style={[
                              LINE,
                              { backgroundColor: under },
                              // The bar at its edge keeps inside the ring's corners.
                              focused ? { borderRadius: corner, overflow: 'hidden' } : null,
                            ]}
                          >
                            {cellsOf((column) => valueOf(row, column), under, null, focused)}
                          </View>
                        );
                      }}
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </Animated.ScrollView>
      {rows.length === 0 && empty !== undefined ? <View style={EMPTY}>{empty}</View> : null}
    </View>
  );
}
