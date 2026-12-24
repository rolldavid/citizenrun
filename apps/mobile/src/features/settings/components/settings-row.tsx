import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { GestureResponderEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

export type SettingsRowProps = {
  icon: IconName;
  label: string;
  /** Where the row leads. A row with none is a button. */
  href?: string;
  onPress?: () => void;
  onPressEvent?: (event: GestureResponderEvent) => void;
  /** The row of the page shown beside the list. */
  current?: boolean;
  /** The label and the icon in the danger color. */
  danger?: boolean;
  /** What the row asked for is on its way: it takes no press and its label pulses. */
  busy?: boolean;
  disabled?: boolean;
  onFocusChange?: (focused: boolean) => void;
  ref?: Ref<ViewInstance>;
  testID: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowCompact,
  paddingVertical: space.x1,
  paddingHorizontal: space.x3,
  borderRadius: radius.control,
};
const LABEL: ViewStyle = { flex: 1, minWidth: 0 };

/** One row of the settings list: an icon, a name and, where it leads to a page, a chevron. */
export function SettingsRow({
  icon,
  label,
  href,
  onPress,
  onPressEvent,
  current = false,
  danger = false,
  busy = false,
  disabled = false,
  onFocusChange,
  ref,
  testID,
}: SettingsRowProps): JSX.Element {
  const theme = useTheme();
  const pulse = usePulse(busy, 'held');
  const tone = disabled ? 'disabled' : danger ? 'danger' : current ? 'onTintBlue' : 'primary';
  return (
    <Pressable
      role={href === undefined ? 'button' : 'link'}
      {...(href === undefined ? {} : { href })}
      {...(busy || onPress === undefined ? {} : { onPress })}
      {...(onPressEvent === undefined ? {} : { onPressEvent })}
      {...(onFocusChange === undefined ? {} : { onFocusChange })}
      {...(ref === undefined ? {} : { ref })}
      label={label}
      current={current}
      disabled={disabled}
      {...(busy ? { state: { busy: true } } : {})}
      hover={current ? 'none' : 'fill'}
      feedback={current ? 'none' : 'fill'}
      radius={radius.control}
      testID={testID}
    >
      <Animated.View
        style={[
          ROW,
          current ? { backgroundColor: theme.color.tintBlue } : null,
          busy ? pulse : null,
        ]}
      >
        <Icon name={icon} size="medium" tone={tone} />
        <View style={LABEL}>
          <Text role="label" tone={tone}>
            {label}
          </Text>
        </View>
        {href === undefined || danger ? null : (
          <Icon name="chevronRight" size="small" tone={current ? 'onTintBlue' : 'secondary'} />
        )}
      </Animated.View>
    </Pressable>
  );
}
