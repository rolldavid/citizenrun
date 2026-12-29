import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { CHATS_PATH } from '@/lib/chat-paths';
import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import { space } from '@/ui/tokens';

import { errorSentence, useInboxT } from '../components/inbox-t';
import { useThreadReady } from '../components/thread-ready-loader';
import { ThreadSkeleton } from '../components/thread-skeleton';
import { useMessagePanes } from '../components/use-message-panes';
import type { ThreadViewModel } from '../view-models/thread.types';
import { useThreadViewModel } from '../view-models/use-thread-view-model';

/** Where Back leads when the thread was opened by its address. */
const INBOX = CHATS_PATH;

const STATE: ViewStyle = { paddingTop: space.x4 };

/** Leaves the thread: back to where it was opened from, or to the inbox. */
function leave(): void {
  goBack(INBOX);
}

/** The frame of a thread state with no thread to draw: a bar with the way back, and one message. */
function StateFrame({
  onBack,
  children,
}: {
  onBack: (() => void) | null;
  children: ReactNode;
}): JSX.Element {
  const panes = useMessagePanes();
  return (
    <Screen
      width={panes === null ? 'column' : 'full'}
      appBar={{ variant: 'screen', title: null, onBack }}
      testID="messages.thread-screen"
    >
      <View style={STATE}>{children}</View>
    </Screen>
  );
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
  // Beside the list of conversations a state draws no chair.
  const art = panes === null ? 'chair' : 'none';

  // What draws a ready thread arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useThreadReady());

  const content = (): JSX.Element => {
    switch (shown.status) {
      case 'loading':
        return <ThreadSkeleton onBack={onBack} />;
      case 'error':
        return (
          <StateFrame onBack={onBack}>
            {shown.code === 'not_found' ? (
              <EmptyState
                kind="empty"
                art={art}
                headingLevel={1}
                title={t('messages:thread.notFound')}
                testID="messages.thread-not-found"
              />
            ) : (
              <EmptyState
                kind="error"
                art={art}
                headingLevel={1}
                title={t('common:states.errorTitle')}
                body={errorSentence(shown.code, t)}
                action={{
                  label: t('common:ui.retry'),
                  onPress: shown.onRetry,
                  testID: 'messages.thread-retry',
                }}
              />
            )}
          </StateFrame>
        );
      case 'offline':
        return (
          <StateFrame onBack={onBack}>
            <EmptyState
              art={art}
              headingLevel={1}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: 'messages.thread-retry',
              }}
            />
          </StateFrame>
        );
      case 'ready':
        return <shown.parts.ReadyThread vm={shown.vm} onBack={onBack} />;
      default:
        return assertNever(shown);
    }
  };

  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {content()}
    </>
  );
}

/** SCR-messages-id: the route's screen. Another thread is another screen, with nothing kept. */
export function ThreadScreen({ routeId }: { routeId: string }): JSX.Element {
  return <ThreadScreenView key={routeId} vm={useThreadViewModel(routeId)} />;
}
