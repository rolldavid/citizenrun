import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { useTheme } from '@/ui/theme';
import { radius, size } from '@/ui/tokens';

const MARK: ViewStyle = {
  width: size.avatar.lg,
  height: size.avatar.lg,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.full,
};

/** The lock over the words of private chats, on a round tint. */
export function LockMark(): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[MARK, { backgroundColor: theme.color.tintBlue }]}>
      <Icon name="lock" tone="brand" />
    </View>
  );
}
