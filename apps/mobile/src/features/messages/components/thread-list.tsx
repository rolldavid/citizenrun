import { useCallback, useMemo } from 'react';
import type { JSX, ReactElement, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { Paged } from '@/lib/view-models/common.types';
import { List } from '@/ui/components/list';
import { ThreadStamp } from '@/ui/components/message-bubble';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { ThreadMessage } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';
import type { ThreadRow } from './present-message-rows';
import { THREAD_COLUMN } from './thread-column';
import { OlderMessagesSkeleton } from './thread-skeleton';

export type ThreadListProps = {
  rows: readonly ThreadRow[];
  status: Paged<unknown>['status'];
  /** Asks for the page of older messages. */
  onEndReached: () => void;
  onRetryMore: () => void;
  /** The ids of the messages on screen. */
  onVisibleChange: (ids: readonly string[]) => void;
  /** Each new value shows the newest message. */
  scrollToEndRequest: number;
  renderBubble: (message: ThreadMessage) => ReactElement;
  /** Drawn in place of a thread with no message; null draws nothing. */
  empty: ReactElement | null;
  /** By message id, the box at each drawn bubble's side that its menu stands by. */
  bubbleRefs: Map<string, RefObject<HostInstance | null>>;
};

type ListStatus = Paged<unknown>['status'];

const WAITING: ViewStyle = { paddingBottom: space.x2 };
// Where a message's menu opens from: a box at the message's own side, as high as its row. A menu
// lines its end edge up with its box's. A received message's box is as wide as a menu, so its menu
// starts at the message's own edge and stays in the thread, off the list beside it.
const MENU_ANCHOR: ViewStyle = { position: 'absolute', top: 0, bottom: 0 };
const OWN_ANCHOR: ViewStyle = { width: size.target };
const RECEIVED_ANCHOR: ViewStyle = { width: size.popoverMin };

function keyOf(row: ThreadRow): string {
  return row.key;
}

function typeOf(row: ThreadRow): string {
  return row.kind;
}

/**
 * The list's own status for a thread's. An older page that is loading is drawn by the header, as
 * bubble-shaped blocks, so the list stays ready; a thread with nothing in it is ready too, which
 * is when the list draws what stands in an empty thread's place.
 */
function listStatus(status: ListStatus, count: number): ListStatus {
  if (count === 0) return 'ready';
  return status === 'end' || status === 'moreFailed' ? status : 'ready';
}

/**
 * The messages of a thread, oldest first, in a list anchored to its bottom: it opens at the newest
 * message and loads older ones from its top. Between the bubbles stand the time stamps, "Seen"
 * under the message it names, and the line that says a request is waiting. A thread always opens
 * at its newest message, so the list keeps no place of its own.
 */
export function ThreadList({
  rows,
  status,
  onEndReached,
  onRetryMore,
  onVisibleChange,
  scrollToEndRequest,
  renderBubble,
  empty,
  bubbleRefs,
}: ThreadListProps): JSX.Element {
  const { t } = useInboxT();
  const { gutter } = useBreakpoint();

  const messageIds = useMemo(
    () => new Set(rows.flatMap((row) => (row.kind === 'bubble' ? [row.key] : []))),
    [rows],
  );
  // The list reports every line on screen; the thread's reader counts messages only.
  const onVisibleRows = useCallback(
    (keys: readonly string[]): void => {
      onVisibleChange(keys.filter((key) => messageIds.has(key)));
    },
    [onVisibleChange, messageIds],
  );

  const draw = useCallback(
    (row: ThreadRow): ReactElement => {
      switch (row.kind) {
        case 'stamp':
          // Its words change with the day it is read on.
          return <ThreadStamp text={row.text} align="center" testID="messages.stamp-live" />;
        case 'bubble': {
          const { id, isOwn } = row.message.message;
          return (
            <View>
              {renderBubble(row.message)}
              <View
                ref={(node) => {
                  // One holder a message, kept while the thread is open: a menu that stands by
                  // it keeps the same one however often the cell is drawn.
                  const held = bubbleRefs.get(id);
                  if (held === undefined) {
                    bubbleRefs.set(id, { current: node });
                  } else {
                    held.current = node;
                  }
                }}
                collapsable={false}
                pointerEvents="none"
                testID="messages.bubble-anchor"
                style={[
                  MENU_ANCHOR,
                  isOwn ? [OWN_ANCHOR, { right: gutter }] : [RECEIVED_ANCHOR, { left: gutter }],
                ]}
              />
            </View>
          );
        }
        case 'seen':
          return (
            <ThreadStamp text={t('messages:thread.seen')} align="end" testID="messages.seen" />
          );
        case 'waiting':
          return (
            <View style={[WAITING, { paddingHorizontal: gutter }]}>
              <Text role="caption" tone="secondary" align="end" testID="messages.waiting">
                {t('messages:thread.waiting')}
              </Text>
            </View>
          );
      }
    },
    [renderBubble, bubbleRefs, gutter, t],
  );
  // The list runs the width of the pane, so it scrolls wherever the pointer is; each line of it
  // keeps to the thread's column.
  const renderItem = useCallback(
    (row: ThreadRow): ReactElement => <View style={THREAD_COLUMN}>{draw(row)}</View>,
    [draw],
  );

  return (
    <List<ThreadRow>
      anchor="bottom"
      items={rows}
      renderItem={renderItem}
      keyOf={keyOf}
      typeOf={typeOf}
      separator="none"
      status={listStatus(status, rows.length)}
      header={status === 'loadingMore' ? <OlderMessagesSkeleton /> : null}
      end={null}
      {...(empty === null ? {} : { empty: <View style={THREAD_COLUMN}>{empty}</View> })}
      // An older page is asked for only while none is on its way.
      {...(status === 'ready' ? { onEndReached } : {})}
      onRetryMore={onRetryMore}
      // A pull at the top of a thread loads older messages.
      onRefresh={onEndReached}
      refreshing={status === 'loadingMore'}
      onVisibleChange={onVisibleRows}
      scrollToEndRequest={scrollToEndRequest}
      testID="messages.thread"
    />
  );
}
