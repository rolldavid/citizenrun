import type { JSX } from 'react';

import { ReauthSheet } from '@/features/auth';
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
  return <ThreadScreenView vm={useSealedThreadViewModel(routeId, open)} />;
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
  const vm = useSealedInboxViewModel(input, open, fresh);
  return (
    <>
      <InboxListPane vm={vm} box={input.box} variant={variant} />
      <ReauthSheet vm={fresh.reauth} />
    </>
  );
}
