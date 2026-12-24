import { useEffect, useId, useRef, useState } from 'react';
import type { JSX, Ref } from 'react';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';

import { elevationStyle } from '@/ui/elevation';
import { useReducedMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Chip } from './chip';
import { Icon } from './icon';
import { IssueChip } from './issue-chip';
import { KeyGroup } from './key-group';
import type { KeyGroupKey } from './key-group';
import { Pressable } from './pressable';
import { Popover } from './popover';

export type ChipRowProps = {
  chips: readonly (
    | { kind: 'plain'; id: string; label: string }
    | { kind: 'issue'; id: string; issueId: string; label: string }
  )[];
  /** Null while no chip is chosen. */
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The label of the chip that ends a row too narrow for every chip, and the name of the popover it opens. */
  moreLabel: string;
  /** The accessible name of the row. */
  label: string;
  /**
   * Of a row on a screen wider than a phone. Default 'more': the chips that fit, then the More chip.
   * 'scroll': every chip in one line that scrolls sideways under a fade.
   */
  overflow?: 'more' | 'scroll';
  testID: string;
};

type RowChip = ChipRowProps['chips'][number];

const ROW: ViewStyle = { flexDirection: 'row', gap: space.x2 };
const WRAPPING: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
// The room a chosen chip's glow takes under the row. The row gives it inside what it scrolls and
// takes it back outside, so the glow is drawn and what follows the row stands where it stood.
const GLOW_ROOM = space.x4;
// A sideways scroller grows down its column unless it is told not to.
const SCROLLER: ViewStyle = { flexGrow: 0, marginBottom: -GLOW_ROOM };
// The scrolling row inside a wider row: the room a chip's shadow and its focus ring take at the
// sides and above, given inside what scrolls and taken back outside.
const RING_ROOM = space.x2;
const INLINE: ViewStyle = {
  marginTop: -RING_ROOM,
  marginHorizontal: -RING_ROOM,
};
/** Which ends of the row hold chips out of sight. */
type Hidden = { before: boolean; after: boolean };
const NONE_HIDDEN: Hidden = { before: false, after: false };
/** The part of the row's window one press of an end's arrow moves it by. */
const STEP_SHARE = 0.75;
// As wide as the arrow and half the fade: the other half passes under the arrow. It covers what the
// glow of a chip under it takes below the row, too.
const END_WIDTH = space.x4 + size.buttonSmall + RING_ROOM;
const END: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: -GLOW_ROOM,
  width: END_WIDTH,
};
const ARROW_BOX: ViewStyle = {
  position: 'absolute',
  top: RING_ROOM,
  height: size.chip,
  width: size.buttonSmall,
  justifyContent: 'center',
};
const ARROW: ViewStyle = {
  width: size.buttonSmall,
  height: size.buttonSmall,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.full,
};
/** How often the scroller reports where it is, in milliseconds: once a frame. */
const SCROLL_REPORT_MS = 16;
// The row never draws lower than one chip while its chips are being measured.
const FITTED: ViewStyle = { minHeight: size.chip };
// Every chip at its own width, laid out where nobody sees or reaches it.
const MEASURING: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  flexDirection: 'row',
  opacity: 0,
};
// The measured chips are as wide as all of them together. This box is the row's own size and cuts
// them there, so they never widen what the row stands in and nothing scrolls sideways to reach them.
const MEASURING_CLIP: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
};
const UNSEEN = {
  pointerEvents: 'none',
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;
const HIDDEN_FROM_READERS = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;
const ROW_END_FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
/** Where the fade has become the page's ground: the arrow stands on the rest. */
const FADE_SHARE = space.x8 / END_WIDTH;
/** The width of the popover that holds the chips a row has no room for. */
const MORE_WIDTH = size.exploreResults.two;

/** The step an arrow key takes along the row: on to the next chip, or back to the one before. */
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

/**
 * How many of the chips, from the first, a row of `room` points holds without cutting one. Every
 * chip where they all fit; otherwise the longest run that leaves room for the More chip after it.
 */
function countThatFit(widths: readonly number[], more: number, room: number): number {
  const all = widths.reduce((sum, width) => sum + width, 0);
  if (all + space.x2 * Math.max(0, widths.length - 1) <= room) {
    return widths.length;
  }
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count === 0 ? 0 : space.x2) + width;
    if (next + space.x2 + more > room) {
      break;
    }
    used = next;
    count += 1;
  }
  return count;
}

/** What a measurement is kept under: a chip that changes its words is measured again. */
function measureKey(chip: RowChip): string {
  return `${chip.kind}:${chip.id}:${chip.label}`;
}

type ChoiceProps = {
  chip: RowChip;
  selected: boolean;
  focusable: boolean;
  target: Ref<ViewInstance>;
  testID: string;
  onPress: () => void;
};

/** One chip of the row as a radio: the issue's chip, or the plain one. */
function Choice({ chip, selected, focusable, target, testID, onPress }: ChoiceProps): JSX.Element {
  return chip.kind === 'issue' ? (
    <IssueChip
      ref={target}
      issueId={chip.issueId}
      name={chip.label}
      role="radio"
      selected={selected}
      focusable={focusable}
      testID={testID}
      onPress={onPress}
    />
  ) : (
    <Chip
      ref={target}
      label={chip.label}
      role="radio"
      selected={selected}
      focusable={focusable}
      testID={testID}
      onPress={onPress}
    />
  );
}

/** The same chip drawn with no target, to be measured. */
function Measured({
  chip,
  selected,
  testID,
}: {
  chip: RowChip;
  selected: boolean;
  testID: string;
}): JSX.Element {
  return chip.kind === 'issue' ? (
    <IssueChip issueId={chip.issueId} name={chip.label} selected={selected} testID={testID} />
  ) : (
    <Chip label={chip.label} selected={selected} testID={testID} />
  );
}

/**
 * The keys of one radiogroup of chips: Right and Left choose the next or the previous chip of
 * `drawn`, stop at the ends, and move focus to the chip chosen.
 */
function useChoiceKeys(
  drawn: readonly RowChip[],
  selectedId: string | null,
  onSelect: (id: string) => void,
): {
  /** The index of the one chip in the Tab order: the chosen one, or the first. */
  stop: number;
  targetOf: (index: number) => Ref<ViewInstance>;
  onKeyDown: (event: KeyGroupKey) => void;
} {
  const targets = useRef<(ViewInstance | null)[]>([]);
  const stop = Math.max(
    drawn.findIndex((chip) => chip.id === selectedId),
    0,
  );
  return {
    stop,
    targetOf: (index) => (target) => {
      targets.current[index] = target;
    },
    onKeyDown: (event) => {
      const step = stepOf(event.key);
      if (step === null) {
        return;
      }
      event.preventDefault();
      const index = stop + step;
      const next = drawn[index];
      if (next === undefined) {
        return;
      }
      onSelect(next.id);
      targets.current[index]?.focus();
    },
  };
}

/** What the scrolling row knows of itself: where each chip lies along it, how wide its window is and how far it is scrolled. */
type RowView = {
  scroller: ScrollViewInstance | null;
  places: Map<string, { x: number; width: number }>;
  windowWidth: number | null;
  contentWidth: number;
  scrolled: number;
};

/** Which ends hold more than a point of the row out of sight. */
function hiddenEndsOf(row: RowView): Hidden {
  if (row.windowWidth === null) return NONE_HIDDEN;
  return {
    before: row.scrolled > 1,
    after: row.contentWidth - row.windowWidth - row.scrolled > 1,
  };
}

/**
 * The end of a row that goes on out of sight: the row fades into the page there, and an arrow over
 * the end moves it along. The arrow is for a pointer alone: a keyboard and a screen reader reach
 * every chip through the group.
 */
function RowEnd({
  side,
  label,
  onPress,
  testID,
}: {
  side: 'before' | 'after';
  /** The row's own name. No reader comes to the arrow, and a control always has a name. */
  label: string;
  onPress: () => void;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const id = `row-end-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const after = side === 'after';
  const ground = theme.color.bg;
  return (
    <View
      style={[END, after ? { right: 0 } : { left: 0 }]}
      pointerEvents="box-none"
      {...HIDDEN_FROM_READERS}
    >
      <View style={ROW_END_FILL} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={id} x1={after ? '0' : '1'} y1="0" x2={after ? '1' : '0'} y2="0">
              <Stop offset="0" stopColor={ground} stopOpacity={0} />
              <Stop offset={FADE_SHARE} stopColor={ground} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${id})`} />
        </Svg>
      </View>
      <View style={[ARROW_BOX, after ? { right: RING_ROOM } : { left: RING_ROOM }]}>
        <Pressable
          role="button"
          label={label}
          focusable={false}
          radius={radius.full}
          testID={testID}
          onPress={onPress}
        >
          <View
            style={[
              ARROW,
              { backgroundColor: theme.color.surface },
              elevationStyle(theme.name, 'raised'),
            ]}
          >
            <Icon name={after ? 'chevronRight' : 'back'} size="small" tone="primary" />
          </View>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Scrolls the row so the chip `id` is wholly in view, a gutter clear of either edge. False where
 * the chip's place or the window's width is not known yet.
 */
function showChip(row: RowView, id: string | null, gutter: number, animated: boolean): boolean {
  const place = id === null ? undefined : row.places.get(id);
  if (place === undefined || row.windowWidth === null) {
    return false;
  }
  const start = place.x - gutter;
  const end = place.x + place.width + gutter;
  if (start < row.scrolled) {
    row.scroller?.scrollTo({ x: Math.max(0, start), animated });
  } else if (end > row.scrolled + row.windowWidth) {
    row.scroller?.scrollTo({ x: end - row.windowWidth, animated });
  }
  return true;
}

/**
 * Every chip in one line that scrolls sideways. On a phone it starts at the gutter and runs to the
 * screen's edges; `inline`, inside a wider row, it fades out at an end that holds more.
 */
function ScrollingRow({
  chips,
  selectedId,
  onSelect,
  label,
  testID,
  inline,
}: ChipRowProps & { inline: boolean }): JSX.Element {
  const screen = useBreakpoint();
  const gutter = inline ? RING_ROOM : screen.gutter;
  // A chip brought into view stands clear of the fade, not under it.
  const clear = inline ? space.x8 + size.buttonSmall : gutter;
  const reduced = useReducedMotion();
  const keys = useChoiceKeys(chips, selectedId, onSelect);
  const row = useRef<RowView>({
    scroller: null,
    places: new Map(),
    windowWidth: null,
    contentWidth: 0,
    scrolled: 0,
  });
  const [hidden, setHidden] = useState<Hidden>(NONE_HIDDEN);
  const readEnds = (): void => {
    if (!inline) return;
    const next = hiddenEndsOf(row.current);
    setHidden((before) =>
      before.before === next.before && before.after === next.after ? before : next,
    );
  };
  const move = (direction: 1 | -1): void => {
    const { scroller, scrolled, windowWidth } = row.current;
    const x = Math.max(0, scrolled + direction * (windowWidth ?? 0) * STEP_SHARE);
    scroller?.scrollTo({ x, animated: !reduced });
  };
  // True once the chosen chip has been brought into view for the first time.
  const settled = useRef(false);

  /** The first time the chosen chip's place is known, the row opens on it with no scroll to watch. */
  const settle = (): void => {
    if (!settled.current) {
      settled.current = showChip(row.current, selectedId, clear, false);
    }
  };

  // A new choice is brought into view by the platform's own scroll, and at once under reduced motion.
  useEffect(() => {
    if (settled.current) {
      showChip(row.current, selectedId, clear, !reduced);
    }
  }, [selectedId, clear, reduced]);

  const scroller = (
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
        settle();
        readEnds();
      }}
      onContentSizeChange={(width) => {
        row.current.contentWidth = width;
        readEnds();
      }}
      onScroll={(event) => {
        row.current.scrolled = event.nativeEvent.contentOffset.x;
        readEnds();
      }}
    >
      <KeyGroup
        role="radiogroup"
        accessibilityLabel={label}
        testID={testID}
        onKeyDown={keys.onKeyDown}
      >
        <View
          style={[
            ROW,
            {
              paddingHorizontal: gutter,
              paddingTop: inline ? RING_ROOM : 0,
              paddingBottom: GLOW_ROOM,
            },
          ]}
        >
          {chips.map((chip, index) => (
            <View
              key={chip.id}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                row.current.places.set(chip.id, { x, width });
                settle();
              }}
            >
              <Choice
                chip={chip}
                selected={chip.id === selectedId}
                focusable={index === keys.stop}
                target={keys.targetOf(index)}
                testID={`${testID}-${chip.id}`}
                onPress={() => {
                  onSelect(chip.id);
                }}
              />
            </View>
          ))}
        </View>
      </KeyGroup>
    </ScrollView>
  );
  if (!inline) return scroller;
  return (
    <View style={INLINE}>
      {scroller}
      {hidden.before ? (
        <RowEnd
          side="before"
          label={label}
          testID={`${testID}-back`}
          onPress={() => {
            move(-1);
          }}
        />
      ) : null}
      {hidden.after ? (
        <RowEnd
          side="after"
          label={label}
          testID={`${testID}-next`}
          onPress={() => {
            move(1);
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * The row on a wider screen: the chips that fit, whole, and then the More chip, which opens the
 * rest in a popover. Every chip is measured once in a row nobody sees, and until then nothing is
 * drawn: never a cut chip.
 */
function FittedRow({
  chips,
  selectedId,
  onSelect,
  moreLabel,
  label,
  testID,
}: ChipRowProps): JSX.Element {
  const more = useRef<ViewInstance>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const [moreWidth, setMoreWidth] = useState<number | null>(null);
  const [open, setOpen] = useState(false);

  // A part of a point is counted as a whole one, so a chip that just fits really fits.
  const measured = chips.map((chip) => widths[measureKey(chip)]);
  const known = measured.filter((width) => width !== undefined);
  const ready = room !== null && moreWidth !== null && known.length === chips.length;
  const count = ready ? countThatFit(known, moreWidth, room) : 0;
  const inRow = chips.slice(0, count);
  const inMore = chips.slice(count);
  const rowKeys = useChoiceKeys(inRow, selectedId, onSelect);
  const moreKeys = useChoiceKeys(inMore, selectedId, onSelect);

  // A row that has come to hold every chip has no popover left to show.
  if (open && (!ready || inMore.length === 0)) {
    setOpen(false);
  }

  return (
    <View
      style={FITTED}
      onLayout={(event) => {
        setRoom(event.nativeEvent.layout.width);
      }}
    >
      <View style={MEASURING_CLIP}>
        <View style={MEASURING} {...UNSEEN}>
          {chips.map((chip) => (
            <View
              key={chip.id}
              onLayout={(event: LayoutChangeEvent) => {
                const width = Math.ceil(event.nativeEvent.layout.width);
                const key = measureKey(chip);
                setWidths((before) =>
                  before[key] === width ? before : { ...before, [key]: width },
                );
              }}
            >
              <Measured
                chip={chip}
                selected={chip.id === selectedId}
                testID={`${testID}-measure-${chip.id}`}
              />
            </View>
          ))}
          <View
            onLayout={(event) => {
              setMoreWidth(Math.ceil(event.nativeEvent.layout.width));
            }}
          >
            <Chip label={moreLabel} testID={`${testID}-measure-more`} />
          </View>
        </View>
      </View>
      {ready ? (
        <View style={ROW}>
          {/* A radiogroup owns radios and nothing else: with no chip in the row there is no group. */}
          {inRow.length === 0 ? null : (
            <KeyGroup
              role="radiogroup"
              accessibilityLabel={label}
              testID={testID}
              onKeyDown={rowKeys.onKeyDown}
            >
              <View style={ROW}>
                {inRow.map((chip, index) => (
                  <Choice
                    key={chip.id}
                    chip={chip}
                    selected={chip.id === selectedId}
                    focusable={index === rowKeys.stop}
                    target={rowKeys.targetOf(index)}
                    testID={`${testID}-${chip.id}`}
                    onPress={() => {
                      onSelect(chip.id);
                    }}
                  />
                ))}
              </View>
            </KeyGroup>
          )}
          {/* The More chip is a button, so it stands outside the group. */}
          {inMore.length === 0 ? null : (
            <Chip
              ref={more}
              label={moreLabel}
              role="button"
              expanded={open}
              selected={inMore.some((chip) => chip.id === selectedId)}
              testID={`${testID}-more`}
              onPress={() => {
                setOpen(!open);
              }}
            />
          )}
        </View>
      ) : null}
      {inMore.length === 0 ? null : (
        <Popover
          open={open}
          anchor={more}
          placement="below-end"
          width={MORE_WIDTH}
          label={moreLabel}
          testID={`${testID}-popover`}
          onClose={() => {
            setOpen(false);
          }}
        >
          <KeyGroup role="radiogroup" accessibilityLabel={label} onKeyDown={moreKeys.onKeyDown}>
            <View style={WRAPPING}>
              {inMore.map((chip, index) => (
                <Choice
                  key={chip.id}
                  chip={chip}
                  selected={chip.id === selectedId}
                  focusable={index === moreKeys.stop}
                  target={moreKeys.targetOf(index)}
                  testID={`${testID}-${chip.id}`}
                  onPress={() => {
                    onSelect(chip.id);
                    setOpen(false);
                  }}
                />
              ))}
            </View>
          </KeyGroup>
        </Popover>
      )}
    </View>
  );
}

/**
 * C-ChipRow: one-tap topic switching, as one row of radio chips that is a single Tab stop with the
 * arrow keys inside. On a phone the row scrolls sideways from the gutter, a chip may be cut by the
 * screen's edge to show there is more, and a new choice is brought wholly into view. On a wider
 * screen the row never cuts a chip, never scrolls and never wraps: it ends in the More chip, which
 * opens the rest in a popover and is selected while it holds the choice. With `overflow: 'scroll'`
 * it scrolls on a wider screen too, under a fade with an arrow for a pointer at an end that holds
 * more.
 */
export function ChipRow(props: ChipRowProps): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  if (compact) return <ScrollingRow {...props} inline={false} />;
  return props.overflow === 'scroll' ? (
    <ScrollingRow {...props} inline={true} />
  ) : (
    <FittedRow {...props} />
  );
}
