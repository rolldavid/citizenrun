import { BRAND } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Text } from './text';

export type FlagProps = { label: string };

const PILL: ViewStyle = {
  alignSelf: 'flex-start',
  borderRadius: radius.full,
  paddingVertical: space.tagPadding[0],
  paddingHorizontal: space.tagPadding[1],
};

/**
 * C-Flag: a filing deadline seven days away or fewer, and nothing else. A coral pill with no
 * keyline, never tilted. It is never a target; the closing date follows it in plain type.
 */
export function Flag({ label }: FlagProps): JSX.Element {
  const theme = useTheme();
  if (__DEV__ && label.toLowerCase().includes(BRAND.displayName.toLowerCase())) {
    throw new Error('A flag never carries the product name.');
  }
  return (
    <View style={[PILL, { backgroundColor: theme.color.highlight }]}>
      <Text role="eyebrow" tone="onHighlight" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
