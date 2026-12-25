import type { JSX } from 'react';
import { View } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule } from '@/ui/tokens';

export type RuleProps = {
  /** What it parts: 'strong' two groups, 'soft' two rows inside a group. */
  variant: 'strong' | 'soft';
  /** Default 'none'; 'gutter' holds the seam in from each side by the screen's gutter. */
  inset?: 'none' | 'gutter';
};

/**
 * C-Rule: the seam between two groups or two rows. It draws nothing: the page has no dividers, so
 * space alone parts what stands on either side. Decorative, so hidden from screen readers.
 */
export function Rule({ inset = 'none' }: RuleProps): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View
      style={{
        alignSelf: 'stretch',
        height: rule.hairline,
        marginHorizontal: inset === 'gutter' ? layout.gutter : 0,
      }}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    />
  );
}
