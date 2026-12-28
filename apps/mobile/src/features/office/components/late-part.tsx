import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { OnDemand } from '@/lib/on-demand';
import { useIsOnline } from '@/lib/view-models/query';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { focusTarget } from '@/ui/focus';
import { space } from '@/ui/tokens';

const FAILED: ViewStyle = { alignItems: 'flex-start', gap: space.x2 };

/**
 * A part of a block whose code is asked for when somebody opens it. Code that does not come is said
 * in the part's own place, with a way to ask again: the page around it stays as it is. The button
 * that asks again goes as it is pressed, so it gives the focus to the line that opened the part.
 */
export function LatePart<P>({
  source,
  opener,
  waiting = null,
  testID,
  children,
}: {
  source: OnDemand<P>;
  /** The control that opened the part. */
  opener: RefObject<ViewInstance | null>;
  /** What keeps the place while the code is on its way. */
  waiting?: ReactNode;
  testID: string;
  children: (parts: P) => ReactNode;
}): JSX.Element {
  const { t } = useTranslation();
  const online = useIsOnline();
  const { parts, failed, retry } = source.useParts();
  if (parts !== null) {
    return <>{children(parts)}</>;
  }
  return failed ? (
    <View style={FAILED} role="status" aria-live="polite" testID={`${testID}-failed`}>
      <Text role="caption" tone="secondary">
        {online ? t('states.errorTitle') : t('states.offlineTitle')}
      </Text>
      <Button
        variant="secondary"
        size="sm"
        label={t('ui.retry')}
        onPress={() => {
          if (opener.current !== null) focusTarget(opener.current);
          retry();
        }}
        testID={`${testID}-retry`}
      />
    </View>
  ) : (
    <>{waiting}</>
  );
}
