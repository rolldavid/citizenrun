import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { RowsCard } from './rows-card';
import { Rule } from './rule';
import { SectionHeader } from './section-header';
import { Text } from './text';

export type CommitteeFactsProps = {
  title: string;
  /** Each fact's sentence, as it was sent. */
  facts: readonly string[];
  /** Each fact is `<itemTestID>-<n>` by position. */
  itemTestID: string;
  testID: string;
};

const FACT: ViewStyle = { paddingVertical: space.x3 };

/**
 * C-CommitteeFacts: what a committee's own filings and its own published words say about it, as
 * whole sentences in the order sent, on one card. Each sentence is printed as it
 * arrives, quotation marks and attribution included. No fact draws nothing.
 */
export function CommitteeFacts({
  title,
  facts,
  itemTestID,
  testID,
}: CommitteeFactsProps): JSX.Element | null {
  if (facts.length === 0) {
    return null;
  }
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      <RowsCard>
        <View role="list">
          {facts.map((fact, index) => (
            <View key={index} role="listitem">
              {index === 0 ? null : <Rule variant="soft" />}
              <View style={FACT} testID={`${itemTestID}-${String(index)}`}>
                <Text role="body" selectable={true}>
                  {fact}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </RowsCard>
    </View>
  );
}
