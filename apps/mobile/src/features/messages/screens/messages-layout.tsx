import type { SharedItem } from '@citizenrun/shared';
import { useCallback, useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import { EmptyState } from '@/ui/components/empty-state';
import { showToast } from '@/ui/components/toast';

import { errorSentence, useInboxT } from '../components/inbox-t';
import { MessagesSplitView } from '../components/messages-split';
import { useListPane, useNewChat } from '../components/ready-parts';
import { useMessagePanes } from '../components/use-message-panes';
import { NewChatContext } from '../view-models/new-chat-start';

/** The list pane once its code is here. Until then its place stays empty, and says what went wrong. */
function ListPane(): JSX.Element | null {
  const { t } = useInboxT();
  const { parts, failed, retry } = useListPane();
  if (parts !== null) return <parts.ConnectedListPane />;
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

type Opened = { seq: number; open: boolean; sharing: SharedItem | null };

/** New chat once its code is here. Code that does not come closes it again, with a word on it. */
function NewChatHost({ seq, open, sharing, onClose }: Opened & { onClose: () => void }) {
  const { t } = useInboxT();
  const { parts, failed } = useNewChat();
  useEffect(() => {
    if (!failed) return;
    showToast({ kind: 'error', text: errorSentence('internal', t) });
    onClose();
  }, [failed, onClose, t]);
  // Each opening is a sheet of its own, with nothing of the last one in it.
  return parts === null || failed ? null : (
    <parts.NewChat key={seq} open={open} sharing={sharing} onClose={onClose} />
  );
}

/**
 * The frame of every Messages route. Where two panes do not fit it is the stack alone: the inbox,
 * Requests and a thread are screens of their own. On a wider screen the list of conversations
 * stands at the left of whatever the stack shows; its code comes with that width alone. New chat is
 * held here, over both, so it stays as it is while the window changes its width.
 */
export function MessagesLayout({ children }: { children: ReactNode }): JSX.Element {
  const panes = useMessagePanes();
  const [newChat, setNewChat] = useState<Opened>({ seq: 0, open: false, sharing: null });
  const start = useCallback((sharing?: SharedItem): void => {
    setNewChat(({ seq }) => ({ seq: seq + 1, open: true, sharing: sharing ?? null }));
  }, []);
  const close = useCallback((): void => {
    setNewChat((held) => ({ ...held, open: false }));
  }, []);
  return (
    <NewChatContext.Provider value={start}>
      <MessagesSplitView list={panes === null ? null : <ListPane />}>{children}</MessagesSplitView>
      {newChat.seq === 0 ? null : <NewChatHost {...newChat} onClose={close} />}
    </NewChatContext.Provider>
  );
}
