import type { JSX } from 'react';

import { CHATS_PATH, dmPath, newDmUserOf } from '@/lib/chat-paths';
import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { heldPrivately } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { head } from '@/platform/head';

import { useInboxT } from '../components/inbox-t';
import { useChatParts } from '../components/ready-parts';
import { ThreadStateView } from '../components/thread-states';
import { useMessagePanes } from '../components/use-message-panes';
import type { ThreadViewModel } from '../view-models/thread.types';
import { usePrivateChatsHere } from '../view-models/use-private-chats';
import { useThreadViewModel } from '../view-models/use-thread-view-model';

import { useSealedScreens } from './sealed-screens';

/** Where Back leads when the thread was opened by its address. */
const INBOX = CHATS_PATH;
const LOADING: ThreadViewModel = { status: 'loading' };

/** Leaves the thread: back to where it was opened from, or to the inbox. */
function leave(): void {
  goBack(INBOX);
}

/**
 * SCR-messages-id: every state of a thread, drawn from its view-model. On a phone it is a
 * screen of its own with a way back; on a wider screen it is the right pane beside the list of
 * conversations, with none. The document's title names Messages and never the other member.
 */
export function ThreadScreenView({ vm }: { vm: ThreadViewModel }): JSX.Element {
  const { t } = useInboxT();
  const panes = useMessagePanes();
  const onBack = panes === null ? leave : null;
  // What draws a ready thread arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useChatParts());

  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {shown.status === 'ready' ? (
        <shown.parts.ReadyThread vm={shown.vm} onBack={onBack} />
      ) : (
        <ThreadStateView vm={shown} onBack={onBack} />
      )}
    </>
  );
}

function PlainThread({ routeId }: { routeId: string }): JSX.Element {
  return <ThreadScreenView vm={useThreadViewModel(routeId)} />;
}

function OpenThread({ routeId, open }: { routeId: string; open: OpenChats }): JSX.Element {
  const screens = useSealedScreens();
  return screens.status === 'ready' ? (
    <screens.parts.SealedThread routeId={routeId} open={open} />
  ) : (
    <ThreadScreenView vm={screens} />
  );
}

/** One page for a person, also when their conversation gets its own address while somebody writes in it. */
function pageOf(routeId: string): string {
  return newDmUserOf(dmPath(routeId)) ?? heldPrivately().meant.get(routeId) ?? routeId;
}

/** SCR-messages-id: the route's screen. Another thread is another screen, with nothing kept. */
export function ThreadScreen({ routeId }: { routeId: string }): JSX.Element {
  const state = usePrivateChatsHere();
  switch (state.status) {
    case 'closed':
      return <PlainThread key={routeId} routeId={routeId} />;
    case 'opening':
      return <ThreadScreenView vm={LOADING} />;
    case 'failed':
      return (
        <ThreadScreenView vm={{ status: 'error', code: 'unavailable', onRetry: state.onRetry }} />
      );
    case 'open':
      return <OpenThread key={pageOf(routeId)} routeId={routeId} open={state.open} />;
  }
}
