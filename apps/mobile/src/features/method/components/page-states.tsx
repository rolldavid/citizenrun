import type { ErrorCode } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { goBack } from '@/lib/navigation';
import { EmptyState } from '@/ui/components/empty-state';
import { size, space } from '@/ui/tokens';

import { errorSentence, useMethodWords } from './method-words';

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
/**
 * A link that stands on a line of its own keeps a target's height to itself, and one that takes
 * two lines keeps clear of the link under it.
 */
/** A row its link fills alone: handed to the link, so that the whole row answers a press. */
export const LINK_ROW: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingVertical: space.x1,
};

/** Out of a screen reader's way: the loading blocks after the first, which say nothing new. */
export const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Back from a method page: where the reader came from, or Home on a direct load. */
export function leave(): void {
  goBack('/');
}

/** The room a full-screen state stands in, under the screen's bar. */
function StateBox({ children }: { children: ReactNode }): JSX.Element {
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
  const { t } = useMethodWords();
  return (
    <StateBox>
      <EmptyState
        kind="empty"
        art="chair"
        title={t('funding:ui.notFound.title')}
        action={{ label: t('profile:empty.explore'), href: '/explore', testID: actionTestID }}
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
  const { t, plain } = useMethodWords();
  return (
    <StateBox>
      <EmptyState
        kind="error"
        art="chair"
        title={t('common:states.errorTitle')}
        body={errorSentence(code, plain)}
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
  const { t } = useMethodWords();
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
