import type { JSX } from 'react';

import { ReauthLayer } from '@/features/auth';
import { EncryptedLayer, FreshLayer, useEncryptedAsk } from '@/features/sealed';
import { useMe } from '@/features/system';
import { passkeyOf } from '@/lib/chats-passkey';
import { drawnState } from '@/lib/on-demand';
import type { OpenGroups } from '@/lib/private-groups-here';

import { GROUP_PARTS } from '../components/group-parts';
import { useChatParts } from '../components/ready-parts';
import { useFreshStart } from '../view-models/use-fresh-start';
import { usePrivateRoomViewModel } from '../view-models/use-private-room-view-model';

import { RoomScreenView } from './room-screen';

// The screen of a private group. Its code loads only as one is opened.

/** A group whose messages are encrypted. Its sheet knows what the keys say of its people. */
export function SealedRoom({ routeId, open }: { routeId: string; open: OpenGroups }): JSX.Element {
  const fresh = useFreshStart(open);
  const { me } = useMe();
  const way = passkeyOf(open);
  const ask = useEncryptedAsk(way, me?.id ?? null);
  const { vm, byKeys } = usePrivateRoomViewModel(routeId, open, fresh.onSync, {
    way,
    onFirst: ask.onFirst,
    starting: fresh.starting,
  });
  const shown = drawnState(vm, useChatParts());
  const data = shown.status === 'ready' && shown.vm.data.access === 'member' ? shown.vm.data : null;
  return (
    <>
      <RoomScreenView vm={vm} group={GROUP_PARTS} />
      {shown.status !== 'ready' || data === null || data.group === null ? null : (
        <shown.parts.GroupInfo
          key={data.group.seq}
          room={data.room}
          panel={data.group}
          byKeys={byKeys}
        />
      )}
      {ask.vm === null ? null : <EncryptedLayer vm={ask.vm} />}
      {fresh.sync === null ? null : <FreshLayer vm={fresh.sync} />}
      <ReauthLayer vm={fresh.reauth} />
    </>
  );
}
