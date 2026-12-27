// MAP-controls: "Near me". The map keeps no position: the press only asks the view-model, which
// answers with a camera request (MAP-privacy).
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';

export type NearMeButtonProps = {
  /** The compact breakpoint: the icon alone. */
  compact: boolean;
  disabled: boolean;
  onPress: () => void;
};

// On one line at the right with the wider button under it.
const AT_THE_EDGE: ViewStyle = { alignSelf: 'flex-end' };
const TEST_ID = 'explore.map-near-me';

export function NearMeButton({ compact, disabled, onPress }: NearMeButtonProps): JSX.Element {
  const { t } = useTranslation(['explore']);
  const label = t('explore:map.nearMe');
  if (compact) {
    return (
      <IconButton
        variant="framed"
        icon="near"
        label={label}
        disabled={disabled}
        onPress={onPress}
        testID={TEST_ID}
      />
    );
  }
  return (
    <View style={AT_THE_EDGE}>
      <Button
        variant="secondary"
        size="sm"
        icon="near"
        label={label}
        disabled={disabled}
        onPress={onPress}
        testID={TEST_ID}
      />
    </View>
  );
}
