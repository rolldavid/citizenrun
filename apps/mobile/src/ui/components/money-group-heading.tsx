import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Rule } from './rule';
import { Text } from './text';

export type MoneyGroupHeadingProps = {
  text: string;
  /** True for a heading sent as a sentence; false for a short label. */
  sentence: boolean;
  level: 3;
};

const UNDER: ViewStyle = { paddingBottom: space.x2 };

/**
 * C-MoneyGroupHeading: the heading of one group of money rows. A short label is an eyebrow with no
 * rule over it, quieter than the section's own. A heading sent as a sentence is drawn whole, in the
 * strong body weight over a soft rule: it wraps and is never shortened.
 */
export function MoneyGroupHeading({ text, sentence, level }: MoneyGroupHeadingProps): JSX.Element {
  if (!sentence) {
    return (
      <View style={UNDER}>
        <Text role="eyebrow" tone="secondary" heading={level}>
          {text}
        </Text>
      </View>
    );
  }
  return (
    <View>
      <View style={UNDER}>
        <Text role="bodyStrong" heading={level}>
          {text}
        </Text>
      </View>
      <Rule variant="soft" />
    </View>
  );
}
