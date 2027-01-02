import type { JSX } from 'react';

import { useMe } from '@/features/system';
import { CHATS_PATH } from '@/lib/chat-paths';
import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { groupsArePrivate, groupsIn } from '@/lib/private-groups-here';
import type { OpenGroups } from '@/lib/private-groups-here';
import { head } from '@/platform/head';

import { useGroupSheetAhead } from '../components/group-code';
import { GroupLayer } from '../components/group-layer';
import type { GroupParts } from '../components/group-parts';
import { useInboxT } from '../components/inbox-t';
import { useChatParts } from '../components/ready-parts';
import { ThreadStateView } from '../components/thread-states';
import { useMessagePanes } from '../components/use-message-panes';
import type { RoomViewModel } from '../view-models/room.types';
import { usePrivateChatsHere } from '../view-models/use-private-chats';
import { useRoomViewModel } from '../view-models/use-room-view-model';

import { useSealedRoom } from './sealed-room-screen';

/** Leaves the room's screen: back to where it was opened from, or to the list of chats. */
function back(): void {
  goBack(CHATS_PATH);
}

/**
 * Every state of a group or a discussion, drawn from its view-model: a screen of its own on a phone,
 * the right pane on a wider one. The document's title names Chats and never the room.
 */
export function RoomScreenView({
  vm,
  group,
}: {
  vm: RoomViewModel;
  /** What only a private group draws, from the screen of one. */
  group?: GroupParts;
}): JSX.Element {
  const { t } = useInboxT();
  const onBack = useMessagePanes() === null ? back : null;
  const shown = drawnState(vm, useChatParts());
  // What the press on its people opens.
  useGroupSheetAhead(
    shown.status === 'ready' &&
      shown.vm.data.access === 'member' &&
      shown.vm.data.room.kind === 'group',
  );
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {shown.status === 'ready' ? (
        <shown.parts.ReadyRoom vm={shown.vm} onBack={onBack} group={group} />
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
        <GroupLayer key={data.group.seq} room={data.room} panel={data.group} />
      )}
    </>
  );
}

const LOADING: RoomViewModel = { status: 'loading' };

function PrivateRoom({ id, open }: { id: string; open: OpenGroups }): JSX.Element {
  const screens = useSealedRoom();
  return screens.status === 'ready' ? (
    <screens.parts.SealedRoom routeId={id} open={open} />
  ) : (
    <RoomScreenView vm={screens} />
  );
}

/** A group where the server has opened private ones: it waits until this device's chats are open. */
function OpenGroup({ id }: { id: string }): JSX.Element {
  const { me } = useMe();
  const state = usePrivateChatsHere();
  switch (state.status) {
    case 'closed':
      return <OpenRoom kind="group" id={id} />;
    case 'opening':
      return <RoomScreenView vm={LOADING} />;
    case 'failed':
      return (
        <RoomScreenView vm={{ status: 'error', code: 'unavailable', onRetry: state.onRetry }} />
      );
    case 'open': {
      const open = groupsIn(me, state.open);
      // A version of the encryption without groups: they are what they were.
      return open === null ? (
        <OpenRoom kind="group" id={id} />
      ) : (
        <PrivateRoom id={id} open={open} />
      );
    }
  }
}

/** The route's screen. Another room is another screen, with nothing kept. */
export function RoomScreen({
  kind,
  routeId,
}: {
  kind: 'group' | 'discussion';
  routeId: string;
}): JSX.Element {
  const { me } = useMe();
  return kind === 'group' && groupsArePrivate(me) ? (
    <OpenGroup key={routeId} id={routeId} />
  ) : (
    <OpenRoom key={routeId} kind={kind} id={routeId} />
  );
}
