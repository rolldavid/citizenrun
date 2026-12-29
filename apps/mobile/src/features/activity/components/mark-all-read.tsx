import { useLayoutEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';

import { Button } from '@/ui/components/button';
import { pageOf, restFocus } from '@/ui/components/focus-rest';

import { useActivityT } from './use-activity-t';

/**
 * "Mark all as read", beside the head of the newest day while something is unread. It goes with the
 * last unread row, and hands a focus it held to the page's title.
 */
export function MarkAllRead({ onPress }: { onPress: () => void }): JSX.Element {
  const { t } = useActivityT();
  const box = useRef<HostInstance>(null);
  useLayoutEffect(() => {
    const page = pageOf(box.current);
    return () => {
      if (page !== null) {
        // After the button has left the page.
        requestAnimationFrame(() => {
          restFocus(page);
        });
      }
    };
  }, []);
  return (
    <View ref={box}>
      <Button
        variant="quiet"
        size="sm"
        label={t('activity:markAllRead')}
        onPress={onPress}
        testID="activity.mark-all-read"
      />
    </View>
  );
}
