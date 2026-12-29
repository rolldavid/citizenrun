import { useCallback, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import { EmptyState } from '@/ui/components/empty-state';

import { errorSentence, useInboxT } from '../components/inbox-t';
import { MessagesSplitView } from '../components/messages-split';
import { NewMessageContext } from '../components/new-message';
import { useListPane } from '../components/ready-parts';
import { useMessagePanes } from '../components/use-message-panes';
import { PickerHoldContext, usePickers } from '../view-models/picker-hold';

/** The list pane once its code is here. Until then its place stays empty, and says what went wrong. */
function ListPane({
  onNewMessage,
}: {
  onNewMessage: (start: (() => void) | null) => void;
}): JSX.Element | null {
  const { t } = useInboxT();
  const { parts, failed, retry } = useListPane();
  if (parts !== null) return <parts.ConnectedListPane onNewMessage={onNewMessage} />;
  if (!failed) return null;
  return (
    <EmptyState
      kind="error"
      art="none"
      title={t('common:states.errorTitle')}
      body={errorSentence('internal', t)}
      action={{ label: t('common:ui.retry'), onPress: retry, testID: 'messages.retry' }}
    />
  );
}

/**
 * The frame of every Messages route. Where two panes do not fit it is the stack alone: the inbox,
 * Requests and a thread are screens of their own. On a wider screen the list of conversations
 * stands at the left of whatever the stack shows; its code comes with that width alone.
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
        <MessagesSplitView list={panes === null ? null : <ListPane onNewMessage={tell} />}>
          {children}
        </MessagesSplitView>
      </NewMessageContext.Provider>
    </PickerHoldContext.Provider>
  );
}
