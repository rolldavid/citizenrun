import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Text } from './text';

export type LargerBillsProps = {
  /** The lines that say larger or mixed bills touch the topic, in the order given. */
  lines: readonly string[];
};

const LINES: ViewStyle = { gap: space.x1 };

/**
 * C-LargerBills: the lines that say larger or mixed bills touch a topic and are listed, not
 * counted. Each in the secondary caption, as it was sent. No line draws nothing.
 */
export function LargerBills({ lines }: LargerBillsProps): JSX.Element | null {
  if (lines.length === 0) {
    return null;
  }
  return (
    <View style={LINES}>
      {lines.map((line, index) => (
        <Text key={index} role="caption" tone="secondary" selectable={true}>
          {line}
        </Text>
      ))}
    </View>
  );
}
