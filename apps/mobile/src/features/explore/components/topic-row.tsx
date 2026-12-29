import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';

import { KeyGroup } from '@/ui/components/key-group';
import type { KeyGroupKey } from '@/ui/components/key-group';
import { useReducedMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import type { Topic } from './present-topics';
import { TopicChip } from './topic-chip';

export type TopicRowProps = {
  topics: readonly Topic[];
  /** The id of the topic in force. */
  selectedId: string;
  onFilter: (topic: Topic) => void;
  onHeart: (topic: Topic) => void;
  label: string;
};

// The room a chip's shadow and its focus ring take, given inside what is cut and taken back outside.
const ROOM_ABOVE = space.x2;
const ROOM_UNDER = space.x4;
const LINE_GAP = space.x2;
const LINE: ViewStyle = { flexDirection: 'row', gap: LINE_GAP };
const SCROLLER: ViewStyle = {
  flexGrow: 0,
  marginTop: -ROOM_ABOVE,
  marginBottom: -ROOM_UNDER,
};
const CLIP: ViewStyle = {
  overflow: 'hidden',
  marginTop: -ROOM_ABOVE,
  marginBottom: -ROOM_UNDER,
  marginHorizontal: -ROOM_ABOVE,
  paddingTop: ROOM_ABOVE,
  paddingHorizontal: ROOM_ABOVE,
};
// The lines after the first stand further down than what is cut, so none of their chips is seen.
const WRAPPING: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: LINE_GAP,
  rowGap: size.chip,
};
const UNSEEN: ViewStyle = { opacity: 0 };
const UNSEEN_PROPS = {
  pointerEvents: 'none',
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

type Part = 'filter' | 'heart';
const keyOf = (id: string, part: Part): string => `${part}:${id}`;

/**
 * The keys of a row that is one Tab stop: Right and Left go over every label and every heart, Home and
 * End to the first and the last, and nothing is chosen on the way. A topic whose heart moved it keeps
 * the focus by its id.
 */
function useRowKeys(topics: readonly Topic[], selectedId: string) {
  const targets = useRef(new Map<string, ViewInstance>());
  const [at, setAt] = useState<string | null>(null);
  const keys = topics.flatMap((topic) =>
    topic.heart === null
      ? [keyOf(topic.id, 'filter')]
      : [keyOf(topic.id, 'filter'), keyOf(topic.id, 'heart')],
  );
  const chosen = keyOf(selectedId, 'filter');
  const stop = at !== null && keys.includes(at) ? at : keys.includes(chosen) ? chosen : keys[0];
  // Set by the key that presses a heart; the focus goes with the topic once it has moved.
  const pressedByKey = useRef(false);
  const follow = useRef<string | null>(null);
  const order = topics.map((topic) => topic.id).join(' ');
  useLayoutEffect(() => {
    const key = follow.current;
    follow.current = null;
    if (key !== null) targets.current.get(key)?.focus();
  }, [order]);
  return {
    stop,
    targetOf: (id: string, part: Part) => (target: ViewInstance | null) => {
      const key = keyOf(id, part);
      if (target === null) targets.current.delete(key);
      else targets.current.set(key, target);
    },
    onFocus: (id: string, part: Part) => (focused: boolean) => {
      if (focused) setAt(keyOf(id, part));
    },
    onHeartPressed: (id: string) => {
      if (pressedByKey.current) follow.current = keyOf(id, 'heart');
      pressedByKey.current = false;
    },
    onKeyDown: (event: KeyGroupKey) => {
      pressedByKey.current = event.key === 'Enter' || event.key === ' ';
      const from = stop === undefined ? -1 : keys.indexOf(stop);
      const to =
        event.key === 'ArrowRight'
          ? from + 1
          : event.key === 'ArrowLeft'
            ? from - 1
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? keys.length - 1
                : null;
      const next = to === null ? undefined : keys[to];
      if (to === null) return;
      event.preventDefault();
      if (next !== undefined) targets.current.get(next)?.focus();
    },
  };
}

type RowKeys = ReturnType<typeof useRowKeys>;

function Cell({
  topic,
  row,
  keys,
}: {
  topic: Topic;
  row: Pick<TopicRowProps, 'selectedId' | 'onFilter' | 'onHeart'>;
  keys: RowKeys;
}): JSX.Element {
  return (
    <TopicChip
      topic={topic}
      selected={topic.id === row.selectedId}
      onFilter={() => {
        row.onFilter(topic);
      }}
      onHeart={() => {
        keys.onHeartPressed(topic.id);
        row.onHeart(topic);
      }}
      filterFocusable={keys.stop === keyOf(topic.id, 'filter')}
      heartFocusable={keys.stop === keyOf(topic.id, 'heart')}
      filterRef={keys.targetOf(topic.id, 'filter')}
      heartRef={keys.targetOf(topic.id, 'heart')}
      onFilterFocus={keys.onFocus(topic.id, 'filter')}
      onHeartFocus={keys.onFocus(topic.id, 'heart')}
    />
  );
}

/**
 * Where the topic with `id` begins in the line; null until every chip before it is
 * measured. It is counted from the widths: a browser reports no chip that only moves, as those do when a heart
 * changes the order.
 */
export function startOf(
  topics: readonly Pick<Topic, 'id'>[],
  id: string,
  widths: ReadonlyMap<string, number>,
): number | null {
  let start = 0;
  for (const topic of topics) {
    if (topic.id === id) return start;
    const width = widths.get(topic.id);
    if (width === undefined) return null;
    start += width + LINE_GAP;
  }
  return null;
}

/** A phone's row: every topic in one line that scrolls sideways from edge to edge. */
export function ScrollingTopics({
  topics,
  selectedId,
  onFilter,
  onHeart,
  label,
  coveredEnd = 0,
}: TopicRowProps & {
  /** The points at the row's end that something stands over. */
  coveredEnd?: number;
}): JSX.Element {
  const { gutter } = useBreakpoint();
  const reduced = useReducedMotion();
  const keys = useRowKeys(topics, selectedId);
  const scroller = useRef<ScrollViewInstance>(null);
  const view = useRef({ widths: new Map<string, number>(), width: 0, at: 0 });
  // The chosen topic comes into the row's window: one from the panel, and one that was chosen before
  // the row was there, once the row is measured. A heart moves nothing here.
  const [measured, setMeasured] = useState(false);
  const latest = useRef(topics);
  useEffect(() => {
    latest.current = topics;
  });
  useEffect(() => {
    const { widths, width, at } = view.current;
    const start = startOf(latest.current, selectedId, widths);
    const own = widths.get(selectedId);
    if (start === null || own === undefined || width === 0) return;
    // The line begins a gutter in.
    const end = start + own + 2 * gutter + coveredEnd - width;
    if (start < at) {
      scroller.current?.scrollTo({ x: start, animated: !reduced });
    } else if (end > at) {
      scroller.current?.scrollTo({ x: end, animated: !reduced });
    }
  }, [selectedId, gutter, coveredEnd, reduced, measured]);
  return (
    <ScrollView
      ref={scroller}
      horizontal={true}
      showsHorizontalScrollIndicator={false}
      style={SCROLLER}
      scrollEventThrottle={16}
      onLayout={(event) => {
        view.current.width = event.nativeEvent.layout.width;
        if (view.current.widths.size >= topics.length) setMeasured(true);
      }}
      onScroll={(event) => {
        view.current.at = event.nativeEvent.contentOffset.x;
      }}
    >
      <KeyGroup
        role="group"
        accessibilityLabel={label}
        testID={EXPLORE_TEST_IDS.chips}
        onKeyDown={keys.onKeyDown}
      >
        <View
          style={[
            LINE,
            {
              paddingTop: ROOM_ABOVE,
              paddingBottom: ROOM_UNDER,
              paddingLeft: gutter,
              paddingRight: gutter + coveredEnd,
            },
          ]}
        >
          {topics.map((topic) => (
            <View
              key={topic.id}
              onLayout={(event) => {
                const { widths, width } = view.current;
                widths.set(topic.id, event.nativeEvent.layout.width);
                if (widths.size >= topics.length && width > 0) setMeasured(true);
              }}
            >
              <Cell topic={topic} row={{ selectedId, onFilter, onHeart }} keys={keys} />
            </View>
          ))}
        </View>
      </KeyGroup>
    </ScrollView>
  );
}

/** A measured width is a whole number, so each chip may be this much wider than it says. */
const ROUNDING = 1;

/**
 * How many topics have room in the first line. It is counted from their widths and not read from their
 * places: a browser reports a chip that grows and not one that only moves, as each does when a heart
 * or a choice changes the order. Every one counts as seen until all of them are measured.
 */
export function countFitting(
  topics: readonly Pick<Topic, 'id'>[],
  widths: ReadonlyMap<string, number>,
  room: number | null,
): number {
  if (room === null || topics.some((topic) => !widths.has(topic.id))) return topics.length;
  let end = -LINE_GAP;
  const over = topics.findIndex((topic) => {
    end += LINE_GAP + (widths.get(topic.id) ?? 0) + ROUNDING;
    return end > room;
  });
  // "All issues" is always there.
  return over === -1 ? topics.length : Math.max(1, over);
}

/**
 * The row of a wider screen: the topics that fit whole in one line. The others wrap out of what is
 * drawn, where no pointer, key or reader meets them: the panel holds every one.
 */
export function FittedTopics({
  topics,
  selectedId,
  onFilter,
  onHeart,
  label,
  panel,
  onUnseen,
}: TopicRowProps & {
  /** The button of the panel: it takes the focus of a topic that has left the line. */
  panel: RefObject<ViewInstance | null>;
  /** The ids that have no room. */
  onUnseen: (ids: readonly string[]) => void;
}): JSX.Element {
  const [widths, setWidths] = useState<ReadonlyMap<string, number>>(new Map());
  const [room, setRoom] = useState<number | null>(null);
  const [height, setHeight] = useState<number>(size.chip);
  const first = topics[0]?.id ?? '';
  const fitting = countFitting(topics, widths, room);
  const keys = useRowKeys(topics.slice(0, fitting), selectedId);
  const unseen = topics.slice(fitting).map((topic) => topic.id);
  const unseenKey = unseen.join(' ');
  const lastHeart = useRef<string | null>(null);
  useEffect(() => {
    const ids = unseenKey === '' ? [] : unseenKey.split(' ');
    onUnseen(ids);
    if (lastHeart.current !== null && ids.includes(lastHeart.current)) panel.current?.focus();
    lastHeart.current = null;
  }, [unseenKey, onUnseen, panel]);
  return (
    <View style={[CLIP, { height: height + ROOM_ABOVE + ROOM_UNDER }]}>
      <KeyGroup
        role="group"
        accessibilityLabel={label}
        testID={EXPLORE_TEST_IDS.chips}
        onKeyDown={(event) => {
          keys.onKeyDown(event);
          lastHeart.current =
            (event.key === 'Enter' || event.key === ' ') && keys.stop?.startsWith('heart:') === true
              ? keys.stop.slice('heart:'.length)
              : null;
        }}
      >
        <View
          style={WRAPPING}
          onLayout={(event) => {
            setRoom(event.nativeEvent.layout.width);
          }}
        >
          {topics.map((topic, index) => (
            <View
              key={topic.id}
              style={index < fitting ? null : UNSEEN}
              {...(index < fitting ? {} : UNSEEN_PROPS)}
              onLayout={(event) => {
                const { width, height: tall } = event.nativeEvent.layout;
                if (topic.id === first) setHeight(tall);
                setWidths((before) =>
                  before.get(topic.id) === width ? before : new Map([...before, [topic.id, width]]),
                );
              }}
            >
              <Cell topic={topic} row={{ selectedId, onFilter, onHeart }} keys={keys} />
            </View>
          ))}
        </View>
      </KeyGroup>
    </View>
  );
}
