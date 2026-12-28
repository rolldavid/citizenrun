import { assertNever } from '@citizenrun/shared';
import type { LocationResult } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { districtTitle } from '@/lib/view-models/district-title';
import { ListRow } from '@/ui/components/list-row';
import { space } from '@/ui/tokens';

import { SETTINGS_NAMESPACES } from './settings-translation';
import type { SettingsT } from './settings-translation';
import { useSettingsPanes } from './use-settings-panes';

type District = LocationResult['districts'][number];

export type DistrictRowsProps = {
  /** The districts of the place just saved, in the order they were answered. */
  districts: LocationResult['districts'];
};

// Row cards standing alone, 8 apart.
const ROWS: ViewStyle = { gap: space.x2 };

/** The level of a district in words. */
function levelText(level: District['district']['level'], t: SettingsT): string {
  switch (level) {
    case 'local':
      return t('settings:location.levelLocal');
    case 'county':
      return t('settings:location.levelCounty');
    case 'state':
      return t('settings:location.levelState');
    case 'federal':
      return t('settings:location.levelFederal');
    case 'special':
      return t('settings:location.levelSpecial');
    default:
      return assertNever(level);
  }
}

/**
 * The districts a saved location falls in, one row each: its name over its level. A district whose
 * lines are not exact says it may include the person. The rows lead nowhere.
 */
export function DistrictRows({ districts }: DistrictRowsProps): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  // Beside the settings list the page is a card already, so its rows stand on that one.
  const inPane = useSettingsPanes() !== null;
  return (
    <View role="list" style={ROWS}>
      {districts.map(({ district, approximate }) => {
        const level = levelText(district.level, t);
        return (
          <View key={district.id} role="listitem">
            <ListRow
              size="compact"
              form={inPane ? 'inCard' : 'floating'}
              title={districtTitle(district.name)}
              subtitle={approximate ? t('settings:location.levelApprox', { level }) : level}
              testID="settings.location-district"
            />
          </View>
        );
      })}
    </View>
  );
}
