import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useTheme } from '@/ui/theme';
import { radius, size } from '@/ui/tokens';
import { Icon } from './icon';

const MARK: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.small,
};

export function RowIcon({
  name,
}: {
  name: 'layers' | 'coins' | 'clock' | 'pin' | 'arrow';
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        MARK,
        { backgroundColor: name === 'clock' ? theme.color.well : theme.color.tintBlue },
      ]}
    >
      <Icon name={name} size="standard" tone={name === 'clock' ? 'secondary' : 'brand'} />
    </View>
  );
}
