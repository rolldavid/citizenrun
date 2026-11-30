// MAP-states: the one sentence the map says about itself, on a surface block in the free area.
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { useElevation } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, space } from '@/ui/tokens';

export type MapNoticeKind = 'offline' | 'error' | 'zoomIn';

export type MapNoticeProps = {
  kind: MapNoticeKind;
  /** "Try again", drawn for the error kind only. */
  onRetry: () => void;
};

const BLOCK: ViewStyle = {
  maxWidth: mapStyle.noticeMaxWidth,
  padding: space.x3,
  borderRadius: radius.control,
  alignItems: 'center',
  gap: space.x3,
};

/**
 * Which sentence the map shows, in MAP-states' order: offline first, then a load failure, then the
 * zoom-in sentence while the camera is below the shown level's first zoom.
 */
export function noticeKindFor(input: {
  isOffline: boolean;
  status: 'loading' | 'ready' | 'error';
  zoom: number | null;
  firstZoom: number | null;
}): MapNoticeKind | null {
  if (input.isOffline) return 'offline';
  if (input.status === 'error') return 'error';
  if (
    input.status === 'ready' &&
    input.zoom !== null &&
    input.firstZoom !== null &&
    input.zoom < input.firstZoom
  ) {
    return 'zoomIn';
  }
  return null;
}

export function MapNotice({ kind, onRetry }: MapNoticeProps): JSX.Element {
  const theme = useTheme();
  const lift = useElevation('card');
  const { t } = useTranslation(['explore', 'common']);

  // One literal call per kind, so the catalog check reads every key.
  const sentence = (): string => {
    switch (kind) {
      case 'offline':
        return t('explore:map.offline');
      case 'error':
        return t('common:device.map.loadFailed');
      case 'zoomIn':
        return t('explore:map.zoomInNotice');
    }
  };

  return (
    <View
      testID="explore.map-notice"
      aria-live="polite"
      style={[BLOCK, { backgroundColor: theme.color.surface }, lift]}
    >
      <Text role="body" align="center">
        {sentence()}
      </Text>
      {kind === 'error' ? (
        // The button keeps to its own side of whatever holds it: the holder is what the block centres.
        <View>
          <Button
            variant="secondary"
            size="sm"
            label={t('explore:map.retry')}
            onPress={onRetry}
            testID="explore.map-retry"
          />
        </View>
      ) : null}
    </View>
  );
}
