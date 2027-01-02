import { useEffect, useState } from 'react';
import type { JSX } from 'react';

import { GroupSheet } from '../components/group-sheet';
import { GROUP_PARTS } from '../components/group-parts';
import { InboxListPane } from '../components/inbox-list-pane';
import { MessagesSplitView } from '../components/messages-split';
import { NewChatSheet } from '../components/new-chat-sheet';
import { useChatParts } from '../components/ready-parts';
import { useMessagePanes } from '../components/use-message-panes';
import type { GroupViewModel } from '../view-models/group.types';
import type { InboxViewModel } from '../view-models/inbox.types';
import type { NewChatViewModel } from '../view-models/new-chat.types';
import type { RoomViewModel } from '../view-models/room.types';
import type { ThreadViewModel } from '../view-models/thread.types';

import { InboxScreenView } from './inbox-screen';
import { RoomScreenView } from './room-screen';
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
  return (
    <MessagesSplitView list={panes === null ? null : <InboxListPane vm={list} variant="pane" />}>
      <ThreadScreenView vm={vm} />
    </MessagesSplitView>
  );
}

/** The same of a group or a discussion. No route uses this. */
export function RoomScreenPreview({
  vm,
  list,
}: {
  vm: RoomViewModel;
  list: InboxViewModel;
}): JSX.Element {
  const panes = useMessagePanes();
  return (
    <MessagesSplitView list={panes === null ? null : <InboxListPane vm={list} variant="pane" />}>
      <RoomScreenView vm={vm} group={GROUP_PARTS} />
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
    <MessagesSplitView list={<InboxListPane vm={vm} variant="pane" />}>
      <ThreadScreenView vm={thread} />
    </MessagesSplitView>
  );
}

/** New chat over the list, as the layout of Messages holds it. No route uses this. */
export function NewChatPreview({
  vm,
  list,
}: {
  vm: NewChatViewModel;
  list: InboxViewModel;
}): JSX.Element {
  return (
    <>
      <InboxScreenView vm={list} />
      <NewChatSheet vm={vm} />
    </>
  );
}

/** The sheet of a group over its chat. No route uses this. */
export function GroupPreview({
  vm,
  room,
  list,
}: {
  vm: GroupViewModel;
  room: RoomViewModel;
  list: InboxViewModel;
}): JSX.Element {
  // It opens once the chat has taken the focus, as it does for somebody who presses its row.
  const { parts } = useChatParts();
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    if (parts === null) return undefined;
    const opening = requestAnimationFrame(() => {
      setIsOver(true);
    });
    return () => {
      cancelAnimationFrame(opening);
    };
  }, [parts]);
  return (
    <>
      <RoomScreenPreview vm={room} list={list} />
      {isOver ? <GroupSheet vm={vm} /> : null}
    </>
  );
}
