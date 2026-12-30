import { memo, useContext, useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { CHATS_PATH, CHAT_REQUESTS_PATH } from '@/lib/chat-paths';
import { NudgeSlot } from '@/features/nudges';
import { ChatsCardRow, ChatsSealLayer } from '@/features/sealed';
import { useNow } from '@/lib/now';
import { Banner } from '@/ui/components/banner';
import { Button } from '@/ui/components/button';
import { ChatRow } from '@/ui/components/chat-row';
import { EmptyState } from '@/ui/components/empty-state';
import { List } from '@/ui/components/list';
import type { ListProps } from '@/ui/components/list';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { TABS_OVERHANG } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { useShell } from '@/ui/shells/app-shell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type {
  ChatEntry,
  ConversationEntry,
  InboxReady,
  InvitationsViewModel,
} from '../view-models/inbox.types';
import { NewChatContext } from '../view-models/new-chat-start';
import { useInvitationsViewModel } from '../view-models/use-invitations-view-model';

import { ChatFilters, PANE_GUTTER, TABS } from './chat-filters';
import type { Box as BoxName } from './chat-filters';
import { EmptyButtons } from './empty-buttons';
import { useInboxT } from './inbox-t';
import { Invitations } from './invitations';
import { presentChatRow, presentRequestRow } from './present-chat-row';
import type { RowCtx } from './present-chat-row';

// What the inbox and Requests draw once they have loaded: the chats and the picker of a new one.
// Both the screen and the list pane load it on demand, by './ready-parts' (D-448).

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const NOTE: ViewStyle = { paddingTop: space.x3 };
// The room the row of filters reaches into, so that its box ends where the list's begins and a
// screen reader comes to the filters first. What stands under them gives it up, and nothing moves.
const CLEAR_OF_TABS: ViewStyle = { paddingBottom: TABS_OVERHANG };
// The rows start a step under the filters, inside the list, so the first row's shadow is drawn whole.
const HEAD: ViewStyle = { paddingTop: space.x3 };
const HEAD_UNDER_TABS: ViewStyle = { paddingTop: space.x2 - TABS_OVERHANG };
const UNDER_BANNER: ViewStyle = { paddingBottom: space.x3 };
const REQUESTS_ROW: ViewStyle = { paddingBottom: space.x2 };
// The nudge is a row card over the first chat, the row gap between them. The gap stands only
// between what is drawn, so the stack keeps no height while there is no nudge.
const OVER_ROWS: ViewStyle = { gap: space.x2 };
const STALE: ViewStyle = { paddingTop: space.x2 };
// A line and a way on, not the headline of an empty list.
const ON_THE_WAY: ViewStyle = { alignItems: 'center', gap: space.x2, paddingVertical: space.x6 };
const END_ROOM: ViewStyle = { height: space.x6 };

type ReadyProps = {
  data: InboxReady;
  box: BoxName;
  variant: 'screen' | 'pane';
  refreshing: boolean;
  stale: boolean;
};

type RowProps<T> = T & { ctx: RowCtx; selected: boolean };

// A row is drawn anew only when its own chat changes: a refresh keeps the rows that stayed the same.
const Chat = memo(function Chat({ ctx, selected, ...entry }: RowProps<ChatEntry>): JSX.Element {
  const { t } = useInboxT();
  return <ChatRow {...presentChatRow(entry, t, ctx, selected)} />;
});

const Request = memo(function Request({
  ctx,
  selected,
  ...entry
}: RowProps<ConversationEntry>): JSX.Element {
  const { t } = useInboxT();
  return <ChatRow {...presentRequestRow(entry, t, ctx, selected)} />;
});

/** What an empty kind says, and the ways on from it. */
function NoChats({ data, pane }: { data: InboxReady; pane: boolean }): JSX.Element {
  const { t } = useInboxT();
  const { filter } = data.chats;
  const words = {
    all: [t('messages:inbox.emptyAll'), t('messages:inbox.emptyAllBody')],
    dm: [t('messages:inbox.emptyDm'), t('messages:inbox.emptyDmBody')],
    group: [t('messages:inbox.emptyGroup'), t('messages:inbox.emptyGroupBody')],
    discussion: [t('messages:inbox.emptyDiscussion'), t('messages:inbox.emptyDiscussionBody')],
  } as const;
  const soon = {
    all: t('messages:inbox.emptyDmBody'),
    dm: t('messages:inbox.emptyDmBody'),
    group: t('messages:inbox.soonGroup'),
    discussion: t('messages:inbox.soonDiscussion'),
  } as const;
  const isOpen = data.rooms === 'open';
  const [title, openBody] = words[filter];
  const body = isOpen ? openBody : soon[filter];
  // Beside the list, the pane that waits for a conversation holds New chat.
  const startNewChat = useContext(NewChatContext);
  // No claim that there are none, while they are on their way.
  const isArriving = data.seal?.arriving === true && filter !== 'discussion';
  const startsHere =
    filter !== 'discussion' && (isOpen || filter !== 'group') && startNewChat !== null && !pane;
  const explores = filter === 'discussion' || (filter === 'all' && isOpen);
  if (isArriving) {
    return (
      <View style={ON_THE_WAY} role="status" aria-live="polite">
        <Text role="body" tone="secondary" align="center" testID="messages.arriving">
          {t('sealed:card.arriving')}
        </Text>
        {startsHere ? (
          <Button
            variant="quiet"
            label={t('messages:new')}
            onPress={() => {
              startNewChat();
            }}
            testID="messages.empty-new"
          />
        ) : null}
      </View>
    );
  }
  return (
    <>
      <EmptyState art="none" title={title} body={body} />
      <EmptyButtons>
        {startsHere ? (
          <Button
            variant="primary"
            label={t('messages:new')}
            onPress={() => {
              startNewChat();
            }}
            testID="messages.empty-new"
          />
        ) : null}
        {explores ? (
          <Button
            variant="secondary"
            label={t('messages:inbox.explore')}
            href={data.exploreHref}
            testID="messages.empty-explore"
          />
        ) : null}
      </EmptyButtons>
    </>
  );
}

/** Requests with the invitations over them, which this reads itself. */
function LiveBox(props: ReadyProps): JSX.Element {
  return <Loaded {...props} invitations={useInvitationsViewModel()} />;
}

/** The loaded list: the filters over the chats, or the note over the requests and invitations. */
export function ReadyBox(props: ReadyProps): JSX.Element {
  const { invitations } = props.data;
  if (props.box === 'inbox') return <Loaded {...props} invitations={null} />;
  return invitations === null ? (
    <LiveBox {...props} />
  ) : (
    <Loaded {...props} invitations={invitations} />
  );
}

function Loaded({
  data,
  box,
  variant,
  refreshing,
  stale,
  invitations,
}: ReadyProps & { invitations: InvitationsViewModel | null }): JSX.Element {
  const { t, locale } = useInboxT();
  const layout = useBreakpoint();
  const shell = useShell();
  const now = useNow();
  const { chats, conversations, counts, dmsOpen, selectedId, zone } = data;
  const pane = variant === 'pane';
  const isInbox = box === 'inbox';

  const ctx = useMemo<RowCtx>(() => ({ locale, now, zone }), [locale, now, zone]);
  // A screen stands inside its column's gutter and a pane has none of its own. The list runs the
  // whole width either way, so a row card's shadow is not cut at its edge, and each cell keeps the
  // gutter itself.
  const pad: ViewStyle = pane ? { paddingHorizontal: PANE_GUTTER } : {};
  const bleed: ViewStyle = pane ? {} : { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: pane ? PANE_GUTTER : layout.gutter };

  // Messages are paused. One banner stands on a screen: the shell's comes first.
  const paused = !dmsOpen.enabled && shell.banner === null;
  const waiting = counts.requests + counts.invitations;
  const top = (
    <View style={isInbox ? HEAD_UNDER_TABS : HEAD}>
      {paused ? (
        <View style={UNDER_BANNER}>
          <Banner
            kind="info"
            text={dmsOpen.message ?? t('errors:dms_paused')}
            testID="messages.paused"
          />
        </View>
      ) : null}
      {isInbox ? (
        <>
          <View style={[cell, REQUESTS_ROW]}>
            <ListRow
              title={t('messages:requests')}
              subtitle={t('messages:inbox.requests')}
              trailing={waiting > 0 ? { kind: 'count', value: waiting } : { kind: 'chevron' }}
              href={data.requestsHref}
              testID="messages.requests-row"
            />
          </View>
          {data.rooms === 'open' || chats.filter !== 'all' ? null : (
            <View style={[cell, UNDER_BANNER]}>
              <Text role="caption" tone="secondary" testID="messages.rooms-soon">
                {data.rooms === 'soon' ? t('messages:inbox.soon') : t('messages:inbox.joinsPaused')}
              </Text>
            </View>
          )}
          {data.added === null ? null : (
            <View style={[cell, UNDER_BANNER]}>
              <Notice
                kind="info"
                text={t('messages:inbox.added')}
                action={{
                  label: t('common:done'),
                  onPress: data.added.onClose,
                  testID: 'messages.added-close',
                }}
                testID="messages.added"
              />
            </View>
          )}
          {data.seal?.arriving !== true || chats.list.items.length === 0 ? null : (
            <View style={[cell, UNDER_BANNER]} role="status" aria-live="polite">
              <Text role="caption" tone="secondary" testID="messages.arriving">
                {t('sealed:card.arriving')}
              </Text>
            </View>
          )}
          {chats.filter === 'all' ? (
            <View style={[cell, OVER_ROWS]}>
              {/* One line at a time: what private chats say comes before any other. */}
              {data.seal?.card == null ? (
                <NudgeSlot slot="messages_inbox" eligible={true} />
              ) : (
                <ChatsCardRow card={data.seal.card} />
              )}
              {/* Stands for the first row: it takes no room, and the gap falls between the nudge and it. */}
              <View />
            </View>
          ) : null}
        </>
      ) : null}
      {invitations === null ? null : (
        <View style={cell}>
          <Invitations vm={invitations} ctx={ctx} />
        </View>
      )}
    </View>
  );
  // Nothing waits only once both are known: until then the invitations' own place says how it stands.
  const noneInvited =
    invitations === null || (invitations.status === 'ready' && invitations.items.length === 0);
  const onRefresh = (): void => {
    data.onRefresh();
    invitations?.onRetry();
  };

  const shared = {
    separator: 'soft',
    loadingShape: 'row',
    header: top,
    end: <View style={END_ROOM} />,
    onRefresh,
    refreshing,
  } as const satisfies Partial<ListProps<never>>;
  const emptied = (none: ReactElement): ReactElement => (
    <View>
      {top}
      <View style={cell}>{none}</View>
    </View>
  );
  // The list draws its empty state only while it is ready: a list that ended with nothing is that.
  const statusOf = ({
    items,
    status,
  }: {
    items: readonly unknown[];
    status: ListProps<never>['status'];
  }) => (items.length === 0 && status === 'end' ? 'ready' : status);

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
      {isInbox ? (
        <View style={[TABS, CLEAR_OF_TABS, pad]}>
          <ChatFilters filter={chats.filter} onFilter={chats.onFilter} />
        </View>
      ) : (
        <View style={[NOTE, pad]}>
          <Text role="caption" tone="secondary" testID="messages.requests-note">
            {t('messages:inbox.requestsNote')}
          </Text>
        </View>
      )}
      <View style={[FILL, bleed]}>
        {isInbox ? (
          <List<ChatEntry>
            // Each kind is a list of its own, and each keeps its place.
            key={chats.filter}
            {...shared}
            items={chats.list.items}
            renderItem={(entry) => (
              <View style={cell}>
                <Chat {...entry} ctx={ctx} selected={entry.thread.id === selectedId} />
              </View>
            )}
            keyOf={(entry) => entry.thread.id}
            status={statusOf(chats.list)}
            empty={emptied(<NoChats data={data} pane={pane} />)}
            onEndReached={chats.list.onEndReached}
            onRetryMore={chats.list.onRetryMore}
            restoreKey={`${CHATS_PATH}#${chats.filter}`}
            testID="messages.inbox"
          />
        ) : (
          <List<ConversationEntry>
            {...shared}
            items={conversations.items}
            renderItem={(entry) => (
              <View style={cell}>
                <Request {...entry} ctx={ctx} selected={entry.conversation.id === selectedId} />
              </View>
            )}
            keyOf={(entry) => entry.conversation.id}
            status={statusOf(conversations)}
            empty={emptied(
              noneInvited ? (
                <EmptyState
                  art="none"
                  title={t('messages:inbox.requestsEmpty')}
                  body={t('messages:inbox.requestsEmptyBody')}
                />
              ) : (
                <></>
              ),
            )}
            onEndReached={conversations.onEndReached}
            onRetryMore={conversations.onRetryMore}
            restoreKey={`${CHAT_REQUESTS_PATH}#requests`}
            testID="messages.requests"
          />
        )}
      </View>
      {data.seal === undefined ? null : <ChatsSealLayer seal={data.seal} />}
    </View>
  );
}
