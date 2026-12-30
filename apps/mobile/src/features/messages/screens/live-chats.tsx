import type { JSX } from 'react';

import { useOpenChats } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';

import { InboxListPane } from '../components/inbox-list-pane';
import type { InboxListPaneProps } from '../components/inbox-list-pane';
import type { InboxRouteInput } from '../view-models/inbox.types';
import { useInboxViewModel } from '../view-models/use-inbox-view-model';

import { useSealedScreens } from './sealed-screens';

// The list of chats from the route, with private chats where this device has them open.

type Props = { input: InboxRouteInput; variant: InboxListPaneProps['variant'] };

function PlainInbox({ input, variant }: Props): JSX.Element {
  return <InboxListPane vm={useInboxViewModel(input)} box={input.box} variant={variant} />;
}

function OpenInbox({ open, ...props }: Props & { open: OpenChats }): JSX.Element {
  const screens = useSealedScreens();
  return screens.status === 'ready' ? (
    <screens.parts.SealedInbox {...props} open={open} />
  ) : (
    <InboxListPane vm={screens} box={props.input.box} variant={props.variant} />
  );
}

export function LiveInbox(props: Props): JSX.Element {
  const open = useOpenChats();
  return open === null ? <PlainInbox {...props} /> : <OpenInbox {...props} open={open} />;
}
