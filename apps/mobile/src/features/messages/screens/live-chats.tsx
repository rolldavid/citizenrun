import type { JSX } from 'react';

import type { OpenChats } from '@/lib/protected-chats';

import { InboxListPane } from '../components/inbox-list-pane';
import type { InboxListPaneProps } from '../components/inbox-list-pane';
import type { InboxRouteInput } from '../view-models/inbox.types';
import { useInboxViewModel } from '../view-models/use-inbox-view-model';
import { usePrivateChatsHere } from '../view-models/use-private-chats';

import { useSealedScreens } from './sealed-screens';

// The list of chats from the route, with private chats where this device has them open. Until they are,
// the list stands as it is: discussions wait for nothing.

type Props = { input: InboxRouteInput; variant: InboxListPaneProps['variant'] };

function PlainInbox({ input, variant }: Props): JSX.Element {
  const vm = useInboxViewModel(input);
  return <InboxListPane vm={vm} box={input.box} variant={variant} />;
}

function OpenInbox({ open, ...props }: Props & { open: OpenChats }): JSX.Element {
  const screens = useSealedScreens();
  return screens.status === 'ready' ? (
    <screens.parts.SealedInbox {...props} open={open} />
  ) : (
    <PlainInbox {...props} />
  );
}

export function LiveInbox(props: Props): JSX.Element {
  const state = usePrivateChatsHere();
  return state.status === 'open' ? (
    <OpenInbox {...props} open={state.open} />
  ) : (
    <PlainInbox {...props} />
  );
}
