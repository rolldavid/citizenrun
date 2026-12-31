import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EncryptedLayer, KeepCardRow, LockedChatsLayer, StillYoursLayer } from '@/features/sealed';
import type { EncryptedAsk, KeepCard, LockedChats, StillYours } from '@/features/sealed';
import { useNow } from '@/lib/now';
import { ChatRow } from '@/ui/components/chat-row';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { ChatFilters, PANE_GUTTER, TABS } from '../components/chat-filters';
import { useInboxT } from '../components/inbox-t';
import { MessagesSplitView } from '../components/messages-split';
import { MessagesPaneEmpty } from '../components/pane-empty';
import { presentChatRow } from '../components/present-chat-row';
import { useMessagePanes } from '../components/use-message-panes';
import type { InboxViewModel } from '../view-models/inbox.types';

import { InboxScreenView } from './inbox-screen';

// The way into private chats as the screen registry draws it, over and in the list of chats. No
// route uses this file.

const TOP: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x2 };
const ROWS: ViewStyle = { gap: space.x2 };
const PANE_HEAD: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  marginTop: space.x6,
  paddingLeft: space.x2,
};

function stay(): void {
  // The filters of a picture lead nowhere.
}

/** The list of chats with one part at its top and the rows of `kinds` under it. */
function ListWith({
  top,
  list,
  kinds,
}: {
  top: ReactNode;
  list: InboxViewModel;
  kinds: 'all' | 'discussion';
}): JSX.Element {
  const { t, locale } = useInboxT();
  const now = useNow();
  const panes = useMessagePanes();
  const data = list.status === 'ready' ? list.data : null;
  const rows = (data?.chats.list.items ?? []).filter(
    ({ thread }) => kinds === 'all' || thread.kind === kinds,
  );
  const content = (
    <>
      <View style={TABS}>
        <ChatFilters filter="all" onFilter={stay} />
      </View>
      <View style={TOP}>{top}</View>
      {data === null ? null : (
        <View style={ROWS}>
          {rows.map((entry) => (
            <ChatRow
              key={entry.thread.id}
              {...presentChatRow(entry, t, { locale, now, zone: data.zone }, false)}
            />
          ))}
        </View>
      )}
    </>
  );
  if (panes === null) {
    return (
      <Screen
        width="column"
        appBar={{ variant: 'screen', title: t('messages:title'), onBack: null }}
        testID="messages.unlock-preview"
      >
        {content}
      </Screen>
    );
  }
  return (
    <MessagesSplitView
      list={
        <View style={{ paddingHorizontal: PANE_GUTTER }}>
          <View style={PANE_HEAD}>
            <Text role="heading" heading={1}>
              {t('messages:title')}
            </Text>
          </View>
          {content}
        </View>
      }
    >
      <MessagesPaneEmpty />
    </MessagesSplitView>
  );
}

/** The sheet at the first private chat, over the list. */
export function EncryptedAskPreview({
  vm,
  list,
}: {
  vm: EncryptedAsk;
  list: InboxViewModel;
}): JSX.Element {
  return (
    <>
      <InboxScreenView vm={list} />
      <EncryptedLayer vm={vm} />
    </>
  );
}

/** The question which of the other places are still theirs, over the list. */
export function StillYoursPreview({
  vm,
  list,
}: {
  vm: StillYours;
  list: InboxViewModel;
}): JSX.Element {
  return (
    <>
      <InboxScreenView vm={list} />
      <StillYoursLayer vm={vm} />
    </>
  );
}

/** The locked private chats in their place, with the discussions under them. */
export function LockedChatsPreview({
  vm,
  list,
}: {
  vm: LockedChats;
  list: InboxViewModel;
}): JSX.Element {
  return <ListWith top={<LockedChatsLayer vm={vm} />} list={list} kinds="discussion" />;
}

/** The quiet card over the chats. */
export function KeepCardPreview({ vm, list }: { vm: KeepCard; list: InboxViewModel }): JSX.Element {
  return <ListWith top={<KeepCardRow card={vm} />} list={list} kinds="all" />;
}
