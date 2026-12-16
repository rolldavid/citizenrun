import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

type Labels = { open: string; close: string };
const CONTROL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  borderRadius: radius.small,
  paddingHorizontal: space.x3,
  paddingVertical: space.x2,
};
const LABEL: ViewStyle = { flex: 1, minWidth: 0 };
const DETAIL: ViewStyle = { marginTop: space.x4 };

/** Keep the control ahead of the detail so it remains reachable by keyboard. */
export function Disclosure({
  labels,
  icon,
  testID,
  children,
}: {
  labels: Labels;
  icon: 'layers' | 'coins' | 'clock' | 'info';
  testID: string;
  children: ReactNode;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const theme = useTheme();
  const label = expanded ? labels.close : labels.open;
  return (
    <View>
      <Pressable
        role="button"
        label={label}
        state={{ expanded }}
        onPress={() => {
          setExpanded((value) => !value);
        }}
        radius={radius.small}
        testID={testID}
      >
        <View style={[CONTROL, { backgroundColor: theme.color.tintBlue }]}>
          <Icon name={icon} size="medium" tone="brand" />
          <View style={LABEL}>
            <Text role="label" tone="brand">
              {label}
            </Text>
          </View>
          <Icon name={expanded ? 'minus' : 'chevronDown'} size="medium" tone="brand" />
        </View>
      </Pressable>
      {expanded ? <View style={DETAIL}>{children}</View> : null}
    </View>
  );
}
