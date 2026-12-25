import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';
import { ATTRIBUTION_LINKS } from './map-constants';

const ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
};
const UNSEEN: ViewStyle = { ...ROW, opacity: 0 };

/** The place of the credits before the map is drawn: the same words, unseen, unread and unpressed. */
export function DistrictMapCreditRoom(): JSX.Element {
  const { t } = useTranslation(['explore', 'common']);
  const words = [
    t('explore:map.attributionShort'),
    t('explore:map.creditOpenFreeMap'),
    t('explore:map.creditOpenMapTiles'),
    t('common:geo.creditOsm'),
  ];
  return (
    <View
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={UNSEEN}
    >
      {words.map((word) => (
        <Text key={word} role="meta" tone="secondary">
          {word}
        </Text>
      ))}
    </View>
  );
}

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
    <View testID={testID} style={ROW}>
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
