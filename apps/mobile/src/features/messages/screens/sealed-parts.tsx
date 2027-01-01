import type { JSX } from 'react';

import { ReauthLayer } from '@/features/auth';
import { EncryptedLayer, FreshLayer, StillYoursLayer, useEncryptedAsk } from '@/features/sealed';
import { useMe } from '@/features/system';
import { passkeyOf } from '@/lib/chats-passkey';
import type { OpenChats } from '@/lib/protected-chats';

import { InboxListPane } from '../components/inbox-list-pane';
import type { InboxListPaneProps } from '../components/inbox-list-pane';
import type { InboxRouteInput } from '../view-models/inbox.types';
import { useFreshStart } from '../view-models/use-fresh-start';
import { useSealedInboxViewModel } from '../view-models/use-sealed-inbox-view-model';
import { useSealedThreadViewModel } from '../view-models/use-sealed-thread-view-model';

import { ThreadScreenView } from './thread-screen';

// The screens of Chats where private chats are open. Their code loads only there.

export function SealedThread({ routeId, open }: { routeId: string; open: OpenChats }): JSX.Element {
  const fresh = useFreshStart(open);
  const { me } = useMe();
  const way = passkeyOf(open);
  const ask = useEncryptedAsk(way, me?.id ?? null);
  const vm = useSealedThreadViewModel(routeId, open, fresh.onSync, {
    way,
    onFirst: ask.onFirst,
    starting: fresh.starting,
  });
  return (
    <>
      <ThreadScreenView vm={vm} />
      {ask.vm === null ? null : <EncryptedLayer vm={ask.vm} />}
      {fresh.sync === null ? null : <FreshLayer vm={fresh.sync} />}
      <ReauthLayer vm={fresh.reauth} />
    </>
  );
}

export function SealedInbox({
  input,
  open,
  variant,
}: {
  input: InboxRouteInput;
  open: OpenChats;
  variant: InboxListPaneProps['variant'];
}): JSX.Element {
  const fresh = useFreshStart(open);
  const { vm, stillYours } = useSealedInboxViewModel(input, open, fresh, passkeyOf(open));
  return (
    <>
      <InboxListPane vm={vm} variant={variant} />
      {stillYours === null ? null : <StillYoursLayer vm={stillYours} />}
      <ReauthLayer vm={fresh.reauth} />
    </>
  );
}
