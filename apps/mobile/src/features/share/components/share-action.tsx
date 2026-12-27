import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

const CELL: ViewStyle = { flex: 1, maxWidth: size.heroPlate.wide };
const CONTENT: ViewStyle = { alignItems: 'center', gap: space.x2, paddingVertical: space.x1 };
const DISC: ViewStyle = {
  width: size.buttonLarge,
  height: size.buttonLarge,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
};

export type ShareActionProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID: string;
};

/** A further way to share: a round icon with its words under it. */
export function ShareAction({ icon, label, onPress, testID }: ShareActionProps): JSX.Element {
  const theme = useTheme();
  return (
    <View style={CELL}>
      <Pressable role="button" label={label} onPress={onPress} testID={testID}>
        {({ hovered, swapsFill }) => (
          <View style={CONTENT}>
            <View
              style={[
                DISC,
                {
                  backgroundColor: hovered || swapsFill ? theme.color.well : theme.color.tintBlue,
                },
              ]}
            >
              <Icon name={icon} size="standard" tone="brand" />
            </View>
            <Text role="caption" align="center">
              {label}
            </Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}
