import { useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { CHATS_PATH, CHAT_REQUESTS_PATH } from '@/lib/chat-paths';
import { NudgeSlot } from '@/features/nudges';
import { useNow } from '@/lib/now';
import { Banner } from '@/ui/components/banner';
import { ConversationRow } from '@/ui/components/conversation-row';
import { EmptyState } from '@/ui/components/empty-state';
import { List } from '@/ui/components/list';
import { Notice } from '@/ui/components/notice';
import { TABS_OVERHANG } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { useShell } from '@/ui/shells/app-shell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { ConversationEntry, InboxReady } from '../view-models/inbox.types';

import { useInboxT } from './inbox-t';
import { BoxTabs, PANE_GUTTER, TABS } from './inbox-tabs';
import type { Box } from './inbox-tabs';
import { PickerSheet } from './picker-sheet';
import { presentConversationRow } from './present-conversation-row';
import type { PresentCtx } from './present-conversation-row';

// What the inbox and Requests draw once they have loaded: the conversations and the picker of a
// new one. Both the screen and the list pane load it on demand, by './inbox-ready-loader' (D-448).

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const NOTE: ViewStyle = { paddingTop: space.x3 - TABS_OVERHANG };
// The room the row of tabs reaches into, so that its box ends where the list's begins and a screen
// reader comes to the tabs first. What stands under them gives it up, and nothing moves.
const CLEAR_OF_TABS: ViewStyle = { paddingBottom: TABS_OVERHANG };
// The rows start a step under the tabs, inside the list, so the first row's shadow is drawn whole.
const HEAD: ViewStyle = { paddingTop: space.x3 };
const HEAD_UNDER_TABS: ViewStyle = { paddingTop: space.x3 - TABS_OVERHANG };
const UNDER_BANNER: ViewStyle = { paddingBottom: space.x3 };
// The nudge is a row card over the first conversation, the row gap between them. The gap stands
// only between what is drawn, so the stack keeps no height while there is no nudge.
const OVER_ROWS: ViewStyle = { gap: space.x2 };
const STALE: ViewStyle = { paddingTop: space.x2 };
const END_ROOM: ViewStyle = { height: space.x6 };

function keyOf(entry: ConversationEntry): string {
  return entry.conversation.id;
}

type ReadyProps = {
  data: InboxReady;
  box: Box;
  variant: 'screen' | 'pane';
  refreshing: boolean;
  stale: boolean;
};

/** The ready box: the tabs, the note of Requests, and the conversations in one list. */
export function ReadyBox({ data, box, variant, refreshing, stale }: ReadyProps): JSX.Element {
  const { t, locale } = useInboxT();
  const layout = useBreakpoint();
  const shell = useShell();
  const now = useNow();
  const { conversations, dmsOpen, selectedId } = data;
  const pane = variant === 'pane';

  const ctx = useMemo<PresentCtx>(() => ({ locale, now }), [locale, now]);
  // A screen stands inside its column's gutter and a pane has none of its own. The list runs the
  // whole width either way, so a row card's shadow is not cut at its edge, and each cell keeps the
  // gutter itself.
  const pad: ViewStyle = pane ? { paddingHorizontal: PANE_GUTTER } : {};
  const bleed: ViewStyle = pane ? {} : { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: pane ? PANE_GUTTER : layout.gutter };

  // Messages are paused. One banner stands on a screen: the shell's comes first.
  const paused = !dmsOpen.enabled && shell.banner === null;
  const top = (
    <View style={box === 'requests' ? HEAD : HEAD_UNDER_TABS}>
      {paused ? (
        <View style={UNDER_BANNER}>
          <Banner
            kind="info"
            text={dmsOpen.message ?? t('errors:dms_paused')}
            testID="messages.paused"
          />
        </View>
      ) : null}
      {box === 'inbox' ? (
        <View style={[cell, OVER_ROWS]}>
          <NudgeSlot slot="messages_inbox" eligible={true} />
          {/* Stands for the first row: it takes no room, and the gap falls between the nudge and it. */}
          <View />
        </View>
      ) : null}
    </View>
  );

  const none: ReactElement =
    box === 'inbox' ? (
      <EmptyState
        art={pane ? 'none' : 'chair'}
        title={t('messages:empty.title')}
        body={t('messages:empty.body')}
        // Beside the list, the pane that waits for a conversation holds the button.
        {...(dmsOpen.enabled && !pane
          ? {
              action: {
                label: t('messages:new'),
                onPress: data.onNewMessage,
                variant: 'primary' as const,
                testID: 'messages.empty-new',
              },
            }
          : {})}
      />
    ) : (
      <EmptyState
        art="none"
        title={t('messages:requests.emptyTitle')}
        body={t('messages:requests.emptyBody')}
      />
    );
  const ended = conversations.items.length === 0 && conversations.status === 'end';

  return (
    <View style={FILL}>
      {pane && stale ? (
        <View style={[STALE, pad]}>
          <Notice
            kind="info"
            text={t('common:ui.offline')}
            action={{
              label: t('common:ui.retry'),
              onPress: data.onRefresh,
              testID: 'messages.offline-retry',
            }}
          />
        </View>
      ) : null}
      <View style={[TABS, CLEAR_OF_TABS, pad]}>
        <BoxTabs
          box={box}
          requests={data.counts.requests}
          inboxHref={data.inboxHref}
          requestsHref={data.requestsHref}
        />
      </View>
      {box === 'requests' ? (
        <View style={[NOTE, pad]}>
          <Text role="caption" tone="secondary" testID="messages.requests-note">
            {t('messages:requests.note')}
          </Text>
        </View>
      ) : null}
      <View style={[FILL, bleed]}>
        <List<ConversationEntry>
          items={conversations.items}
          renderItem={(entry) => (
            <View style={cell}>
              <ConversationRow {...presentConversationRow(entry, t, ctx, selectedId)} />
            </View>
          )}
          keyOf={keyOf}
          separator="soft"
          loadingShape="row"
          // The list draws its empty state only while it is ready: a list that ended with nothing is that.
          status={ended ? 'ready' : conversations.status}
          header={top}
          empty={
            <View>
              {top}
              <View style={cell}>{none}</View>
            </View>
          }
          end={<View style={END_ROOM} />}
          onEndReached={conversations.onEndReached}
          onRetryMore={conversations.onRetryMore}
          onRefresh={data.onRefresh}
          refreshing={refreshing}
          restoreKey={box === 'inbox' ? `${CHATS_PATH}#inbox` : `${CHAT_REQUESTS_PATH}#requests`}
          testID={box === 'inbox' ? 'messages.inbox' : 'messages.requests'}
        />
      </View>
      <PickerSheet picker={data.picker} />
    </View>
  );
}
