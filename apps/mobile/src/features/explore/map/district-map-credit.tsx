import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';
import { ATTRIBUTION_LINKS } from './map-constants';

export function DistrictMapCredit({ testID }: { testID: string }): JSX.Element {
  const { t } = useTranslation(['explore', 'common']);
  const title = t('explore:map.attributionShort');
  const credits = [
    {
      id: 'openfreemap',
      name: t('explore:map.creditOpenFreeMap'),
      href: ATTRIBUTION_LINKS.openFreeMap,
    },
    {
      id: 'openmaptiles',
      name: t('explore:map.creditOpenMapTiles'),
      href: ATTRIBUTION_LINKS.openMapTiles,
    },
    {
      id: 'openstreetmap',
      name: t('common:geo.creditOsm'),
      href: ATTRIBUTION_LINKS.openStreetMap,
    },
  ] as const;

  return (
    <View
      testID={testID}
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.x2 }}
    >
      <Text role="meta" tone="secondary">
        {title}
      </Text>
      {credits.map((credit) => (
        <Link
          key={credit.id}
          variant="bare"
          external={true}
          href={credit.href}
          label={credit.name}
          testID={`${testID}-${credit.id}`}
        >
          <Text role="meta" tone="secondary">
            {credit.name}
          </Text>
        </Link>
      ))}
    </View>
  );
}
