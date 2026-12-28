// MAP-controls: on a tablet and a desktop the map's own controls stand on one bar, as the levels do:
// the wider map, the way to where you are, the region in view, and closer and further. Where the map
// is narrow the words that an icon can stand for are left out, and a tooltip says them.
import type { MapArea } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { BarCell } from './bar-cell';
import { JumpControl } from './jump-control';

export type ControlBarProps = {
  /** Whether the map is wide now, and the way in and out of it; null where no list stands beside the map. */
  wide: { on: boolean; onToggle: () => void } | null;
  /** The region in view, and the covered ones: with one alone there is nowhere to go. */
  area: MapArea;
  covered: readonly MapArea[];
  /** Whether the map can be zoomed by a button: it is where it has a pointer. */
  zooms: boolean;
  /** False on a map too narrow for the words. */
  words: boolean;
  /** The map is not there yet. */
  disabled: boolean;
  onNearMe: () => void;
  onJump: (area: MapArea) => void;
  /** One zoom level in (1) or out (-1). */
  onZoom: (step: 1 | -1) => void;
};

const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  columnGap: space.pip,
  padding: space.x1 - rule.hairline,
  borderRadius: radius.control,
};
const RULE: ViewStyle = { width: rule.hairline, height: size.icon.medium };
const KEY: ViewStyle = {
  paddingVertical: space.pip,
  paddingHorizontal: space.x1 + space.pip,
  borderRadius: radius.small,
};

/** The line between two groups of the bar. */
function BarRule(): JSX.Element {
  const theme = useTheme();
  return <View style={[RULE, { backgroundColor: theme.color.ruleSoft }]} />;
}

export function ControlBar({
  wide,
  area,
  covered,
  zooms,
  words,
  disabled,
  onNearMe,
  onJump,
  onZoom,
}: ControlBarProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const nearMe = t('explore:map.nearMe');
  const wideLabel = wide?.on === true ? t('explore:map.wideOff') : t('explore:map.wideOn');
  return (
    <View
      style={[BAR, { backgroundColor: theme.color.surface }, elevationStyle(theme.name, 'card')]}
      testID="explore.map-controls"
    >
      {wide === null ? null : (
        <>
          <BarCell
            icon={wide.on ? 'collapse' : 'expand'}
            label={wideLabel}
            {...(words ? { word: wideLabel } : {})}
            onPress={wide.onToggle}
            testID="explore.map-wide"
          >
            {wide.on && words ? (
              // The key is a hint for the eye: the button's name is what it does.
              <View
                style={[KEY, { backgroundColor: theme.color.well }]}
                testID="explore.map-wide-key"
                aria-hidden={true}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
              >
                <Text role="meta" tone="secondary">
                  {t('explore:map.wideEscHint')}
                </Text>
              </View>
            ) : null}
          </BarCell>
          <BarRule />
        </>
      )}
      <BarCell
        icon="near"
        label={nearMe}
        {...(words ? { word: nearMe } : {})}
        disabled={disabled}
        onPress={onNearMe}
        testID="explore.map-near-me"
      />
      {covered.length < 2 ? null : (
        <JumpControl
          area={area}
          covered={covered}
          disabled={disabled}
          inBar={true}
          onJump={onJump}
        />
      )}
      {zooms ? (
        <>
          <BarRule />
          <BarCell
            icon="minus"
            label={t('explore:map.zoomOut')}
            disabled={disabled}
            onPress={() => {
              onZoom(-1);
            }}
            testID="explore.map-zoom-out"
          />
          <BarCell
            icon="plus"
            label={t('explore:map.zoomIn')}
            disabled={disabled}
            onPress={() => {
              onZoom(1);
            }}
            testID="explore.map-zoom-in"
          />
        </>
      ) : null}
    </View>
  );
}
