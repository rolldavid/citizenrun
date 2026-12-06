import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Rule } from './rule';
import { Text } from './text';

export type FundingFooterProps = {
  /** The fixed footer line of the Funding section. */
  text: string;
  /** The note that stands when a line was left out; null draws none. */
  note: string | null;
  testID: string;
};

const TEXT: ViewStyle = { marginTop: space.x3 };
const NOTE: ViewStyle = { marginTop: space.x2 };

/**
 * C-FundingFooter: the fixed footer of the Funding section, under a rule, and under it the note for
 * lines this build could not draw. It is always drawn in full, never collapsed or behind a tap.
 */
export function FundingFooter({ text, note, testID }: FundingFooterProps): JSX.Element {
  return (
    <View testID={testID}>
      <Rule variant="strong" />
      <View style={TEXT}>
        <Text role="caption" tone="secondary" selectable={true}>
          {text}
        </Text>
      </View>
      {note === null ? null : (
        <View style={NOTE}>
          <Text role="caption" tone="secondary">
            {note}
          </Text>
        </View>
      )}
    </View>
  );
}
