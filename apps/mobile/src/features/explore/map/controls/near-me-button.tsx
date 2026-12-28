// MAP-controls: "Near me" over a phone's map. The map keeps no position: the press only asks the
// view-model, which answers with a camera request (MAP-privacy).
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/ui/components/icon-button';

export type NearMeButtonProps = {
  disabled: boolean;
  onPress: () => void;
};

export function NearMeButton({ disabled, onPress }: NearMeButtonProps): JSX.Element {
  const { t } = useTranslation(['explore']);
  return (
    <IconButton
      variant="framed"
      icon="near"
      label={t('explore:map.nearMe')}
      disabled={disabled}
      onPress={onPress}
      testID="explore.map-near-me"
    />
  );
}
