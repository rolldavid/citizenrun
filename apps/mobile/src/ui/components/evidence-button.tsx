import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

// The room the receipt row's fill and its focus ring keep at each side of its words. The row
// reaches that far out of the column, so its words stay on the column's edge.
const SIDE = space.x2;
const REACH: ViewStyle = { marginTop: space.x2, marginHorizontal: -SIDE };
// The whole receipt row is the target, at least as high as the smallest one.
const RECEIPT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingVertical: space.x2,
  paddingHorizontal: SIDE,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

type EvidenceButtonProps = {
  receipt: { label: string; accessibilityLabel: string; onPress: () => void };
  testID: string;
};

/** A common target for the original filing or roll call behind a statement. */
export function EvidenceButton({ receipt, testID }: EvidenceButtonProps): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[REACH, { backgroundColor: theme.color.surface, borderRadius: radius.small }]}>
      <Pressable
        role="button"
        label={receipt.accessibilityLabel}
        onPress={receipt.onPress}
        feedback="moveAndFill"
        hover="fill"
        radius={radius.small}
        testID={testID}
      >
        <View style={RECEIPT}>
          <View style={WORDS}>
            <Text role="meta" tone="secondary">
              {receipt.label}
            </Text>
          </View>
          <Icon name="chevronRight" size="small" tone="secondary" />
        </View>
      </Pressable>
    </View>
  );
}
