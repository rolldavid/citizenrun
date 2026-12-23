// MAP-controls: the button that hides the list beside the map and brings it back (D-1087). With
// room it says what it does in words; on a narrow map it is the icon alone under a tooltip. While
// the map is wide it names the key that also brings the list back.
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

export type WideButtonProps = {
  /** Whether the map is wide now. */
  on: boolean;
  /** False on a map too narrow for the words: the icon alone. */
  words: boolean;
  onToggle: () => void;
};

const TEST_ID = 'explore.map-wide';
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const RAISED: ViewStyle = { borderRadius: radius.control };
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
    <View style={ROW}>
      {on ? (
        <View
          style={[
            KEY,
            { backgroundColor: theme.color.surface },
            elevationStyle(theme.name, 'card'),
          ]}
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
      <View style={[RAISED, elevationStyle(theme.name, 'card')]}>
        <Button
          variant="secondary"
          size="sm"
          icon={icon}
          label={label}
          onPress={onToggle}
          testID={TEST_ID}
        />
      </View>
    </View>
  );
}
