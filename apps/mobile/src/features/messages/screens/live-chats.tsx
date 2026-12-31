import type { JSX } from 'react';

import { KeepLayer } from '@/features/sealed';
import type { ChatsSeal } from '@/features/sealed';
import type { OpenChats } from '@/lib/protected-chats';

import { InboxListPane } from '../components/inbox-list-pane';
import type { InboxListPaneProps } from '../components/inbox-list-pane';
import type { InboxRouteInput } from '../view-models/inbox.types';
import { useInboxViewModel } from '../view-models/use-inbox-view-model';
import { useKeepCard } from '../view-models/use-keep-card';
import { usePrivateChatsHere } from '../view-models/use-private-chats';

import { useSealedScreens } from './sealed-screens';

// The list of chats from the route, with private chats where this device has them open. Until they are,
// the list stands as it is: discussions wait for nothing.

type Props = { input: InboxRouteInput; variant: InboxListPaneProps['variant'] };

function PlainInbox({
  input,
  variant,
  seal,
}: Props & { seal?: ChatsSeal | undefined }): JSX.Element {
  const vm = useInboxViewModel(input);
  const shown =
    seal === undefined || vm.status !== 'ready' ? vm : { ...vm, data: { ...vm.data, seal } };
  return <InboxListPane vm={shown} box={input.box} variant={variant} />;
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
  const seal = useKeepCard(state);
  if (state.status === 'open') return <OpenInbox {...props} open={state.open} />;
  return (
    <>
      <PlainInbox {...props} seal={seal} />
      {/* Beside an open private chat it is that chat which asks. */}
      {state.status === 'asking' && state.isWanted && props.input.selectedKind !== 'dm' ? (
        <KeepLayer open={true} onKeep={state.onKeep} onClose={state.onClose} />
      ) : null}
    </>
  );
}
