import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { DrawnState } from '@/lib/on-demand';
import type { ViewState } from '@/lib/view-state';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import { space } from '@/ui/tokens';

import { errorSentence, useInboxT } from './inbox-t';
import { ThreadSkeleton } from './thread-skeleton';
import { useMessagePanes } from './use-message-panes';

const STATE: ViewStyle = { paddingTop: space.x4 };

/** The frame of a thread state with no thread to draw: a bar with the way back, and one message. */
export function ThreadStateFrame({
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

/** What a thread of any kind draws while there is none to show. */
export function ThreadStateView({
  vm,
  onBack,
  wasMember = false,
}: {
  vm: Exclude<DrawnState<ViewState<unknown>, unknown>, { status: 'ready' }>;
  onBack: (() => void) | null;
  /** The person was in this group, as this device knows. */
  wasMember?: boolean;
}): JSX.Element {
  const { t } = useInboxT();
  // The chair has red in it, which no chat draws.
  switch (vm.status) {
    case 'loading':
      return <ThreadSkeleton onBack={onBack} />;
    case 'error':
      return (
        <ThreadStateFrame onBack={onBack}>
          {vm.code === 'not_found' ? (
            <EmptyState
              kind="empty"
              art="none"
              headingLevel={1}
              title={wasMember ? t('messages:thread.noAccess') : t('messages:thread.notFound')}
              testID="messages.thread-not-found"
            />
          ) : (
            <EmptyState
              kind="error"
              art="none"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: 'messages.thread-retry',
              }}
            />
          )}
        </ThreadStateFrame>
      );
    case 'offline':
      return (
        <ThreadStateFrame onBack={onBack}>
          <EmptyState
            art="none"
            headingLevel={1}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: 'messages.thread-retry',
            }}
          />
        </ThreadStateFrame>
      );
    default:
      return assertNever(vm);
  }
}
