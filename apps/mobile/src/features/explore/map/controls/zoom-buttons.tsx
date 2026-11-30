// MAP-controls: zoom in and out, offered where the map has a pointer and room for them.
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { IconButton } from '@/ui/components/icon-button';
import { space } from '@/ui/tokens';

export type ZoomButtonsProps = {
  disabled: boolean;
  /** One zoom level in (1) or out (-1). */
  onZoom: (step: 1 | -1) => void;
};

const COLUMN: ViewStyle = { alignItems: 'flex-end', gap: space.x1 + space.pip };

export function ZoomButtons({ disabled, onZoom }: ZoomButtonsProps): JSX.Element {
  const { t } = useTranslation(['explore']);
  return (
    <View style={COLUMN}>
      <IconButton
        variant="framed"
        icon="plus"
        label={t('explore:map.zoomIn')}
        disabled={disabled}
        onPress={() => {
          onZoom(1);
        }}
        testID="explore.map-zoom-in"
      />
      <IconButton
        variant="framed"
        icon="minus"
        label={t('explore:map.zoomOut')}
        disabled={disabled}
        onPress={() => {
          onZoom(-1);
        }}
        testID="explore.map-zoom-out"
      />
    </View>
  );
}
