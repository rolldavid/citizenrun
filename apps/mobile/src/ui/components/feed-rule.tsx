import type { JSX } from 'react';
import { View } from 'react-native';

import { space } from '@/ui/tokens';

/** C-FeedRule takes no props. */
export type FeedRuleProps = Record<string, never>;

/**
 * C-FeedRule: the band of ground between feed items, and nowhere else. It draws nothing: the gap
 * itself, `space.feedGap` high, parts one item from the next. Decorative, so hidden from screen readers.
 */
export function FeedRule(): JSX.Element {
  return (
    <View
      style={{ alignSelf: 'stretch', height: space.feedGap }}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    />
  );
}
