import type { JSX } from 'react';

import { CHATS_PATH } from '@/lib/chat-paths';
import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';

import { useInboxT } from '../components/inbox-t';
import { useChatParts } from '../components/ready-parts';
import { ThreadStateView } from '../components/thread-states';
import { useMessagePanes } from '../components/use-message-panes';
import type { RoomViewModel } from '../view-models/room.types';
import { useRoomViewModel } from '../view-models/use-room-view-model';

/** Leaves the room's screen: back to where it was opened from, or to the list of chats. */
function back(): void {
  goBack(CHATS_PATH);
}

/**
 * Every state of a group or a discussion, drawn from its view-model: a screen of its own on a phone,
 * the right pane on a wider one. The document's title names Chats and never the room.
 */
export function RoomScreenView({ vm }: { vm: RoomViewModel }): JSX.Element {
  const { t } = useInboxT();
  const onBack = useMessagePanes() === null ? back : null;
  const shown = drawnState(vm, useChatParts());
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {shown.status === 'ready' ? (
        <shown.parts.ReadyRoom vm={shown.vm} onBack={onBack} />
      ) : (
        <ThreadStateView vm={shown} onBack={onBack} wasMember={'wasMember' in shown} />
      )}
    </>
  );
}

function OpenRoom({ kind, id }: { kind: 'group' | 'discussion'; id: string }): JSX.Element {
  const vm = useRoomViewModel(kind, id);
  const shown = drawnState(vm, useChatParts());
  const data = shown.status === 'ready' && shown.vm.data.access === 'member' ? shown.vm.data : null;
  return (
    <>
      <RoomScreenView vm={vm} />
      {shown.status !== 'ready' || data === null || data.group === null ? null : (
        // Each opening is a sheet of its own, with nothing of the last one in it.
        <shown.parts.GroupInfo key={data.group.seq} room={data.room} panel={data.group} />
      )}
    </>
  );
}

/** The route's screen. Another room is another screen, with nothing kept. */
export function RoomScreen({
  kind,
  routeId,
}: {
  kind: 'group' | 'discussion';
  routeId: string;
}): JSX.Element {
  return <OpenRoom key={routeId} kind={kind} id={routeId} />;
}
