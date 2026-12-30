import { useCallback, useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button } from '@/ui/components/button';
import { List } from '@/ui/components/list';
import { ThreadStamp } from '@/ui/components/message-bubble';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { rule, space, z } from '@/ui/tokens';

import type { RoomEntry, RoomMember } from '../view-models/room.types';

import { BubbleAnchor } from './bubble-anchor';
import type { BubbleRefs } from './bubble-anchor';
import { keepClips } from './clips';
import { useInboxT } from './inbox-t';
import type { RoomRow } from './present-room';
import type { NoteRow } from './seal-rows';
import { SealedNote } from './sealed-note';
import { THREAD_COLUMN } from './thread-column';
import { OlderMessagesSkeleton } from './thread-skeleton';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const NEW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingVertical: space.x2,
};
const LINE: ViewStyle = { flex: 1, height: rule.hairline };
const FAILED: ViewStyle = { ...THREAD_COLUMN, paddingVertical: space.x2 };
// Over the last lines of the list, in the middle of its column, out of the way of what is read.
const DOWN: ViewStyle = {
  position: 'absolute',
  bottom: space.x3,
  left: 0,
  right: 0,
  flexDirection: 'row',
  justifyContent: 'center',
  zIndex: z.sticky,
};
type Row = RoomRow | NoteRow;

function keyOf(row: Row): string {
  return row.key;
}
function typeOf(row: Row): string {
  return row.kind;
}

/** The line over the first message that is new to the reader. */
function NewLine({ gutter }: { gutter: number }): JSX.Element {
  const { t } = useInboxT();
  const theme = useTheme();
  const line = <View style={[LINE, { backgroundColor: theme.color.rule }]} />;
  return (
    <View style={[NEW, { paddingHorizontal: gutter }]} testID="messages.new-line">
      {line}
      <Text role="meta" tone="secondary">
        {t('messages:room.newMessages')}
      </Text>
      {line}
    </View>
  );
}

/** The way back to the newest message, over the end of the list while the reader is further up. */
function ToNewest({ vm }: { vm: RoomMember }): JSX.Element {
  const { t } = useInboxT();
  const shown = !vm.atEnd;
  const fade = useFade(shown);
  // It lies over the last messages, and a hidden one would still take their presses on the web.
  return (
    <Animated.View style={[DOWN, fade]} pointerEvents="box-none">
      {shown ? (
        <Button
          variant="secondary"
          size="sm"
          icon="chevronDown"
          label={vm.hasUnseen ? t('messages:room.newMessages') : t('messages:room.newest')}
          onPress={vm.onNewest}
          testID="messages.to-newest"
        />
      ) : null}
    </Animated.View>
  );
}

/**
 * The messages of a room, oldest first, read in both directions. It opens at the first message that
 * is new, or at its end. What arrives while the reader is further up moves nobody: a button over the
 * end of the list leads there.
 */
export function RoomList({
  vm,
  rows,
  renderBubble,
  empty,
  bubbleRefs,
  gutter,
}: {
  vm: RoomMember;
  rows: readonly Row[];
  renderBubble: (entry: RoomEntry, showsAuthor: boolean) => ReactElement;
  /** Drawn in place of a room with no message. */
  empty: ReactElement;
  bubbleRefs: BubbleRefs;
  gutter: number;
}): JSX.Element {
  const { t } = useInboxT();
  const { older, newer, onOlder, onNewer, onVisible, onAtEnd, show } = vm;

  const bubbles = useMemo(
    () => new Set(rows.flatMap((row) => (row.kind === 'bubble' ? [row.key] : []))),
    [rows],
  );
  const onVisibleRows = useCallback(
    (keys: readonly string[]): void => {
      keepClips(keys);
      onVisible(keys.filter((key) => bubbles.has(key)));
    },
    [onVisible, bubbles],
  );
  const renderItem = useCallback(
    (row: Row): ReactElement => {
      switch (row.kind) {
        case 'stamp':
          return (
            <View style={THREAD_COLUMN}>
              <ThreadStamp text={row.text} align="center" testID="messages.stamp-live" />
            </View>
          );
        case 'note':
          return (
            <View style={THREAD_COLUMN}>
              <SealedNote row={row} />
            </View>
          );
        case 'new':
          return (
            <View style={THREAD_COLUMN}>
              <NewLine gutter={gutter} />
            </View>
          );
        case 'bubble':
          return (
            <View style={THREAD_COLUMN}>
              {renderBubble(row.entry, row.showsAuthor)}
              <BubbleAnchor id={row.key} own={row.entry.message.own} refs={bubbleRefs} />
            </View>
          );
      }
    },
    [renderBubble, bubbleRefs, gutter],
  );

  const below =
    newer === 'loading' ? (
      <OlderMessagesSkeleton />
    ) : newer === 'failed' ? (
      <View style={[FAILED, { paddingHorizontal: gutter }]}>
        <Notice
          kind="error"
          text={t('errors:generic')}
          action={{
            label: t('common:ui.retry'),
            onPress: onNewer,
            testID: 'messages.newer-retry',
          }}
        />
      </View>
    ) : null;

  return (
    <View style={FILL}>
      <List<Row>
        anchor="bottom"
        items={rows}
        renderItem={renderItem}
        keyOf={keyOf}
        typeOf={typeOf}
        separator="none"
        status={
          rows.length === 0
            ? 'ready'
            : older === 'end'
              ? 'end'
              : older === 'failed'
                ? 'moreFailed'
                : 'ready'
        }
        header={older === 'loading' ? <OlderMessagesSkeleton /> : null}
        end={null}
        empty={<View style={THREAD_COLUMN}>{empty}</View>}
        {...(older === 'more' ? { onEndReached: onOlder } : {})}
        onRetryMore={onOlder}
        // A pull at the top of a room loads older messages.
        onRefresh={onOlder}
        refreshing={older === 'loading'}
        onVisibleChange={onVisibleRows}
        scrollToEndRequest={vm.toEnd}
        later={{
          endsEarly: newer !== 'end',
          onReached: newer === 'more' ? onNewer : undefined,
          edge: below,
          openAt: vm.newFrom === null ? null : 'new',
          show,
          onAtEndChange: onAtEnd,
        }}
        testID="messages.thread"
      />
      <ToNewest vm={vm} />
    </View>
  );
}
