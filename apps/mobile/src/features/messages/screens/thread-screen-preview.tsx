import type { JSX } from 'react';

import { InboxListPane } from '../components/inbox-list-pane';
import { MessagesSplitView } from '../components/messages-split';
import { useMessagePanes } from '../components/use-message-panes';
import type { InboxViewModel } from '../view-models/inbox.types';
import type { ThreadViewModel } from '../view-models/thread.types';

import { InboxScreenView } from './inbox-screen';
import { ThreadScreenView } from './thread-screen';

/**
 * A thread as the screen registry draws it: by itself on a phone, and on a wider
 * screen as the right pane beside the list of conversations, as the layout of Messages frames it.
 * No route uses this.
 */
export function ThreadScreenPreview({
  vm,
  list,
}: {
  vm: ThreadViewModel;
  list: InboxViewModel;
}): JSX.Element {
  const panes = useMessagePanes();
  if (panes === null) {
    return <ThreadScreenView vm={vm} />;
  }
  return (
    <MessagesSplitView list={<InboxListPane vm={list} box="inbox" variant="pane" />}>
      <ThreadScreenView vm={vm} />
    </MessagesSplitView>
  );
}

/**
 * The two panes of a wide screen with a thread open, as the screen registry draws the inbox's wide
 * state; below that width, the inbox alone. No route uses this.
 */
export function MessagesSplitPreview({
  vm,
  thread,
}: {
  vm: InboxViewModel;
  thread: ThreadViewModel;
}): JSX.Element {
  const panes = useMessagePanes();
  if (panes === null) {
    return <InboxScreenView vm={vm} />;
  }
  return (
    <MessagesSplitView list={<InboxListPane vm={vm} box="inbox" variant="pane" />}>
      <ThreadScreenView vm={thread} />
    </MessagesSplitView>
  );
}
