import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Flag } from './flag';
import { Text } from './text';
import { WordSpace } from './word-space';

export { closingPartText, closingRowText } from '@citizenrun/shared/pages/closing-words';
export type { ClosingInput } from '@citizenrun/shared/pages/closing-words';

export type DeadlineLineProps = {
  /** The line, already translated (`closingRowText`). */
  text: string;
  /** "5 days to file", drawn as a flag before the date at seven days or fewer of open filing. */
  flagLabel?: string | null;
  testID?: string;
};

// The flag, then the date; the date goes under a flag too wide to share its line.
const FLAGGED: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x1,
};
const DATE: ViewStyle = { flexShrink: 1 };
/**
 * C-DeadlineLine: the closing line of a row in native text, so the date grows with the text size.
 * A date a person acts on is set in the text color: never grey, never meta, and never a day count
 * without its date.
 */
export function DeadlineLine({ text, flagLabel = null, testID }: DeadlineLineProps): JSX.Element {
  const id = testID === undefined ? {} : { testID };
  if (flagLabel === null) {
    return (
      <Text role="caption" tone="primary" {...id}>
        {text}
      </Text>
    );
  }
  return (
    <View style={FLAGGED} testID={testID}>
      <Flag label={flagLabel} />
      <View style={DATE}>
        <WordSpace />
        <Text role="caption" tone="primary">
          {text}
        </Text>
      </View>
    </View>
  );
}
