import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { useActivityT } from './use-activity-t';

const TITLE: ViewStyle = { paddingTop: space.x6, paddingBottom: space.x2 };

/**
 * The page's title from medium up, at the edge its rows start on. It scrolls away with them; on a
 * phone the bar over the page holds the title and this draws nothing.
 */
export function ActivityTitle(): JSX.Element | null {
  const { t } = useActivityT();
  const title = useRef<TextInstance>(null);
  // A screen reader announces the screen by its heading.
  useFocusOnMount(title);
  if (useBreakpoint().breakpoint === 'compact') {
    return null;
  }
  return (
    <View style={TITLE}>
      <Text ref={title} role="title" heading={1}>
        {t('activity:title')}
      </Text>
    </View>
  );
}
