import { usePathname } from 'expo-router';
import { useState } from 'react';
import type { JSX } from 'react';

import { KeepLayer } from '@/features/sealed';
import type { KeepQuestionProps } from '@/features/sealed';
import { CHATS_PATH } from '@/lib/chat-paths';
import { goBack, replaceWith } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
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

/**
 * The question of a private chat, closed once: it leads to the list then. Another page in front of the
 * chat takes the question away and closes nothing; it stands again when the person comes back.
 */
function AskHere({ onKeep, onClose }: Omit<KeepQuestionProps, 'open'>): JSX.Element {
  const path = usePathname();
  const [own] = useState(path);
  const [isClosed, setIsClosed] = useState(false);
  const isHere = path === own;
  if (!isHere && isClosed) setIsClosed(false);
  return (
    <KeepLayer
      open={isHere && !isClosed}
      onKeep={onKeep}
      onClose={() => {
        setIsClosed(true);
        onClose();
        replaceWith(INBOX);
      }}
    />
  );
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
    case 'asking':
      return (
        <>
          <ThreadScreenView vm={LOADING} />
          <AskHere onKeep={state.onKeep} onClose={state.onClose} />
        </>
      );
    case 'open':
      return <OpenThread key={routeId} routeId={routeId} open={state.open} />;
  }
}
