import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

const LINES: ViewStyle = { gap: space.x2 };

/** What it takes to win the office, a sentence a line. */
export function OfficeWin({ sentences }: { sentences: readonly string[] }): JSX.Element {
  return (
    <View style={LINES}>
      {sentences.map((sentence) => (
        <Text key={sentence} role="body">
          {sentence}
        </Text>
      ))}
    </View>
  );
}
