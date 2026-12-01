// MAP-attribution (D-936): where the map library's own attribution button cannot take a token color,
// the map draws this one. It opens the same credits, each a link to its provider.
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { Link } from '@/ui/components/link';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { ATTRIBUTION_LINKS } from '../map-constants';

const ROW: ViewStyle = {
  minHeight: size.listRowCompact,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
const NAME: ViewStyle = { flexShrink: 1 };

export function AttributionButton(): JSX.Element {
  const { t } = useTranslation(['explore', 'common']);
  const [open, setOpen] = useState(false);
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
    <>
      <IconButton
        variant="framed"
        icon="info"
        label={title}
        onPress={() => {
          setOpen(true);
        }}
        testID="explore.map-attribution"
      />
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={title}
        testID="explore.map-attribution-sheet"
      >
        {credits.map((credit) => (
          <Link
            key={credit.id}
            variant="bare"
            external={true}
            href={credit.href}
            label={credit.name}
            testID={`explore.map-credit-${credit.id}`}
          >
            <View style={ROW}>
              <View style={NAME}>
                <Text role="body">{credit.name}</Text>
              </View>
              <Icon name="link" size="medium" tone="secondary" />
            </View>
          </Link>
        ))}
      </Sheet>
    </>
  );
}
