import { useLayoutEffect, useRef } from 'react';
import type { JSX, RefObject } from 'react';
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
 * phone the bar over the page holds the title and this draws nothing. The title of the loading page
 * and the one over the rows are two: the first of them that is drawn takes the focus, and the next
 * leaves it where the person has moved it since.
 */
export function ActivityTitle({
  titledRef,
}: {
  /** Whether this visit has drawn a title already. */
  titledRef: RefObject<boolean>;
}): JSX.Element | null {
  const { t } = useActivityT();
  const title = useRef<TextInstance>(null);
  const target = useRef<TextInstance>(null);
  useLayoutEffect(() => {
    if (titledRef.current) return;
    titledRef.current = true;
    target.current = title.current;
  }, [titledRef]);
  // A screen reader announces the screen by its heading.
  useFocusOnMount(target);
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
