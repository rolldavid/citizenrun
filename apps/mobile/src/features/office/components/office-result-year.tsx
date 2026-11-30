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

/** The year cell of a past result that is not certified yet: the year, and under it the tag that says so (D-322). */
export function OfficeResultYear({ year, unofficial }: OfficeResultYearProps): JSX.Element {
  return (
    <View style={CELL}>
      <Text role="body" numberOfLines={1}>
        {year}
      </Text>
      <Tag variant="outline" label={unofficial} />
    </View>
  );
}
