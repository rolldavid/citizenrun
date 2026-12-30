import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

const ROWS: ViewStyle = { gap: space.x2 };

/** The rows of a section of a person's page that is on its way. */
export function PersonSectionLoading({ testID }: { testID?: string }): JSX.Element {
  return (
    <View style={ROWS} {...(testID === undefined ? {} : { testID })}>
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </View>
  );
}
