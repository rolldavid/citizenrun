// MAP-controls: the button that hides the list beside the map and brings it back (D-1087). With
// room it says what it does in words; on a narrow map it is the icon alone under a tooltip. While
// the map is wide it names the key that also brings the list back.
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

export type WideButtonProps = {
  /** Whether the map is wide now. */
  on: boolean;
  /** False on a map too narrow for the words: the icon alone. */
  words: boolean;
  onToggle: () => void;
};

const TEST_ID = 'explore.map-wide';
const BUTTON: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingHorizontal: space.x3,
  borderRadius: radius.control,
};
const KEY: ViewStyle = {
  paddingVertical: space.pip,
  paddingHorizontal: space.x1 + space.pip,
  borderRadius: radius.small,
};

export function WideButton({ on, words, onToggle }: WideButtonProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const label = on ? t('explore:map.wideOff') : t('explore:map.wideOn');
  const icon = on ? 'collapse' : 'expand';
  if (!words) {
    return (
      <Tooltip text={label}>
        <IconButton
          variant="framed"
          icon={icon}
          label={label}
          onPress={onToggle}
          testID={TEST_ID}
        />
      </Tooltip>
    );
  }
  return (
    <Pressable
      role="button"
      // The key is a hint for the eye: the button's name is what it does.
      label={label}
      hover="none"
      feedback="fill"
      radius={radius.control}
      onPress={onToggle}
      testID={TEST_ID}
    >
      {({ hovered }) => (
        <View
          style={[
            BUTTON,
            { backgroundColor: hovered ? theme.color.hoverBg : theme.color.surface },
            elevationStyle(theme.name, 'card'),
          ]}
        >
          <Icon name={icon} size="medium" />
          <Text role="label" hidden={true}>
            {label}
          </Text>
          {on ? (
            <View
              style={[KEY, { backgroundColor: hovered ? theme.color.surface : theme.color.well }]}
              testID={`${TEST_ID}-key`}
              aria-hidden={true}
              accessibilityElementsHidden={true}
              importantForAccessibility="no-hide-descendants"
            >
              <Text role="meta" tone="secondary">
                {t('explore:map.wideEscHint')}
              </Text>
            </View>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}
