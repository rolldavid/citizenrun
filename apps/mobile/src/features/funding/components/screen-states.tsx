import type { ErrorCode } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { space } from '@/ui/tokens';

import { errorSentence, useFundingWords } from './funding-words';

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };

/** The room a full-screen state stands in, under the screen's bar. */
export function StateBox({ children }: { children: ReactNode }): JSX.Element {
  return <View style={STATE}>{children}</View>;
}

/** A page that is not there: one sentence, and the way on to the offices. */
export function PageNotFound({
  testID,
  actionTestID,
}: {
  testID: string;
  actionTestID: string;
}): JSX.Element {
  const { t } = useFundingWords();
  return (
    <StateBox>
      <EmptyState
        kind="empty"
        art="chair"
        title={t('funding:ui.notFound.title')}
        action={{
          label: t('profile:empty.explore'),
          href: '/explore',
          testID: actionTestID,
        }}
        testID={testID}
      />
    </StateBox>
  );
}

/** A page whose answer failed: what went wrong, and another try. */
export function PageFailed({
  code,
  onRetry,
  retryTestID,
}: {
  /** Null when what failed has no code of its own. */
  code: ErrorCode | null;
  onRetry: () => void;
  retryTestID: string;
}): JSX.Element {
  const { t } = useFundingWords();
  return (
    <StateBox>
      <EmptyState
        kind="error"
        art="chair"
        title={t('common:states.errorTitle')}
        body={errorSentence(code, t)}
        action={{ label: t('common:ui.retry'), onPress: onRetry, testID: retryTestID }}
      />
    </StateBox>
  );
}

/** A page opened for the first time with no connection. */
export function PageOffline({
  onRetry,
  retryTestID,
}: {
  onRetry: () => void;
  retryTestID: string;
}): JSX.Element {
  const { t } = useFundingWords();
  return (
    <StateBox>
      <EmptyState
        art="chair"
        title={t('common:states.offlineTitle')}
        body={t('common:states.offlineBody')}
        action={{ label: t('common:ui.retry'), onPress: onRetry, testID: retryTestID }}
      />
    </StateBox>
  );
}
