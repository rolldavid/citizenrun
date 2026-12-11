import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Text } from './text';

export type CompositionLineProps = {
  /** What the counted votes of a body are made of, as the lines were sent. */
  lines: readonly string[];
  testID: string;
};

const LINES: ViewStyle = { gap: space.x1 };

/**
 * C-CompositionLine: the lines that say what a body's counted votes are made of, under the body's
 * summary. Each in the secondary caption, as it was sent. The split is words: no chart and no party
 * color. No line draws nothing.
 */
export function CompositionLine({ lines, testID }: CompositionLineProps): JSX.Element | null {
  if (lines.length === 0) {
    return null;
  }
  return (
    <View style={LINES} testID={testID}>
      {lines.map((line, index) => (
        <Text key={index} role="caption" tone="secondary" selectable={true}>
          {line}
        </Text>
      ))}
    </View>
  );
}
