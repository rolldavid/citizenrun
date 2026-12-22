import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

export type OfficeResultYearProps = {
  /** "2024 general". */
  year: string;
  /** The word for a result that is not certified. */
  unofficial: string;
};

// The tag stands under the year: the two do not fit the column side by side.
const CELL: ViewStyle = { alignItems: 'flex-start', gap: space.x1, paddingVertical: space.x2 };

export type OfficeResultWordsProps = { text: string; testID?: string };

/**
 * Words of a past result that stand whole in their cell: a winner with a party, the votes of a
 * vote to keep the holder, a turnout with its basis. They wrap, and are never cut.
 */
export function OfficeResultWords({ text, testID }: OfficeResultWordsProps): JSX.Element {
  return (
    <Text role="body" {...(testID === undefined ? {} : { testID })}>
      {text}
    </Text>
  );
}

/** The year cell of a past result that is not certified yet: the year, and under it the tag that says so (D-322). */
export function OfficeResultYear({ year, unofficial }: OfficeResultYearProps): JSX.Element {
  return (
    <View style={CELL}>
      <Text role="body">{year}</Text>
      <Tag variant="outline" label={unofficial} />
    </View>
  );
}
