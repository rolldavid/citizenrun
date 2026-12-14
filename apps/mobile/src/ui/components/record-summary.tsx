import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Text } from './text';

export type RecordSummaryProps = {
  /** The first sentence: how many votes are counted, of how many cast. */
  lead: string;
  /** One sentence per topic, in the order sent; three at most. */
  topics: readonly string[];
  /** The line that says more topics follow below. */
  more: string | null;
  testID: string;
};

const LINES: ViewStyle = { gap: space.x1 };

/**
 * C-RecordSummary: the brief summary of a person's record in one body. The lead and each topic's
 * sentence in the type of every other sentence, each on its own line and in the order sent, then
 * the line that says more follow, in the secondary caption. No box and no ground, and no word the
 * lines do not hold.
 */
export function RecordSummary({ lead, topics, more, testID }: RecordSummaryProps): JSX.Element {
  return (
    <View style={LINES} testID={testID}>
      <Text role="body" selectable={true}>
        {lead}
      </Text>
      {topics.map((line, index) => (
        <Text key={index} role="body" selectable={true}>
          {line}
        </Text>
      ))}
      {more === null ? null : (
        <Text role="caption" tone="secondary">
          {more}
        </Text>
      )}
    </View>
  );
}
