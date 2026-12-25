import { useGlobalSearchParams, usePathname } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import { InboxListPane } from '../components/inbox-list-pane';
import { MessagesSplitView } from '../components/messages-split';
import { NewMessageContext } from '../components/new-message';
import { useMessagePanes } from '../components/use-message-panes';
import { inboxRouteInputFor } from '../view-models/inbox.build';
import { PickerHoldContext, usePickers } from '../view-models/picker-hold';
import { useInboxViewModel } from '../view-models/use-inbox-view-model';

/**
 * The list pane of a wide screen, from the route: the inbox or Requests, with the open thread's row
 * marked. On a thread's route nothing names a box, so the pane keeps the one shown last in this
 * visit, and the inbox where the visit began on a thread. It stays mounted while threads change at
 * its right, so its place in the list and an open picker stay too. It tells the frame how to start
 * a new message, for the pane at its right.
 */
function ConnectedListPane({
  onNewMessage,
}: {
  onNewMessage: (start: (() => void) | null) => void;
}): JSX.Element {
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ share?: string | string[] }>();
  const [lastBox, setLastBox] = useState<'inbox' | 'requests'>('inbox');
  const input = inboxRouteInputFor(pathname, params, lastBox);
  if (input.box !== lastBox) {
    setLastBox(input.box);
  }
  const vm = useInboxViewModel(input);
  const start = vm.status === 'ready' && vm.data.dmsOpen.enabled ? vm.data.onNewMessage : null;
  useEffect(() => {
    onNewMessage(start);
    return () => {
      onNewMessage(null);
    };
  }, [start, onNewMessage]);
  return <InboxListPane vm={vm} box={input.box} variant="pane" />;
}

/**
 * The frame of every Messages route. Where two panes do not fit it is the stack alone: the inbox,
 * Requests and a thread are screens of their own. On a wider screen the list of conversations
 * stands at the left of whatever the stack shows.
 */
export function MessagesLayout({ children }: { children: ReactNode }): JSX.Element {
  const panes = useMessagePanes();
  const [newMessage, setNewMessage] = useState<{ start: (() => void) | null }>({ start: null });
  const tell = useCallback((start: (() => void) | null): void => {
    setNewMessage((known) => (known.start === start ? known : { start }));
  }, []);
  return (
    <PickerHoldContext.Provider value={usePickers()}>
      <NewMessageContext.Provider value={newMessage.start}>
        <MessagesSplitView list={panes === null ? null : <ConnectedListPane onNewMessage={tell} />}>
          {children}
        </MessagesSplitView>
      </NewMessageContext.Provider>
    </PickerHoldContext.Provider>
  );
}
