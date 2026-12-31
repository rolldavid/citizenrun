import { usePathname } from 'expo-router';
import type { JSX } from 'react';

import { head } from '@/platform/head';
import { useFrameRemoval } from '@/ui/use-frame-removal';

import { InboxListPane } from '../components/inbox-list-pane';
import { useInboxT } from '../components/inbox-t';
import { MessagesSplitView } from '../components/messages-split';
import { MessagesPaneEmpty } from '../components/pane-empty';
import { useInboxParts } from '../components/ready-parts';
import { useMessagePanes } from '../components/use-message-panes';
import { inboxRouteInputFor } from '../view-models/inbox.build';
import type { InboxViewModel } from '../view-models/inbox.types';
import { NewChatContext } from '../view-models/new-chat-start';
import type { StartNewChat } from '../view-models/new-chat-start';

import { LiveInbox } from './live-chats';

const NOTHING = (): void => undefined;

/**
 * SCR-messages: every state of the inbox, drawn from its view-model. On a phone it is one
 * screen. On a wider screen it is the list pane beside the right pane with no thread open, as
 * `/chats` opens there.
 */
export function InboxScreenView({
  vm,
  onNewChat = NOTHING,
}: {
  vm: InboxViewModel;
  onNewChat?: StartNewChat;
}): JSX.Element {
  const panes = useMessagePanes();
  return (
    <NewChatContext.Provider value={onNewChat}>
      {panes === null ? (
        <InboxListPane vm={vm} variant="screen" />
      ) : (
        <MessagesSplitView list={<InboxListPane vm={vm} variant="pane" />}>
          <MessagesPaneEmpty />
        </MessagesSplitView>
      )}
    </NewChatContext.Provider>
  );
}

/** The inbox as one screen, from the route: below the width that holds two panes. */
function ConnectedInbox({ share }: { share: string | string[] | undefined }): JSX.Element {
  const pathname = usePathname();
  const input = inboxRouteInputFor(pathname, share === undefined ? {} : { share });
  return <LiveInbox input={input} variant="screen" />;
}

/**
 * SCR-messages: the route's screen. On a wide screen the layout of
 * Messages already draws the list at the left, so the route draws only the right pane with no
 * thread open.
 */
export function InboxScreen({ share }: { share?: string | string[] }): JSX.Element {
  const { t } = useInboxT();
  const panes = useMessagePanes();
  useFrameRemoval(useInboxParts(), 'messages.inbox');
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {panes === null ? <ConnectedInbox share={share} /> : <MessagesPaneEmpty />}
    </>
  );
}
