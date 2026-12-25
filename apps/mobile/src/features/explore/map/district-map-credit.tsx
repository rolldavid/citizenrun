import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';
import { ATTRIBUTION_LINKS } from './map-constants';

/** The gap between the map's card, which may be pressed, and its credit. */
const ROOM = { top: space.x2 };

export function DistrictMapCredit({ testID }: { testID: string }): JSX.Element {
  const { t } = useTranslation(['explore', 'common']);
  const theme = useTheme();
  const layout = useBreakpoint();
  const line = typeRoles.meta.lineHeight * theme.textScale * layout.fontScale;
  // On a narrow column the credits take two lines. The lines stand as far apart as two of the
  // smallest targets do, so that a press on one credit never opens the one under it.
  const rowGap = Math.max(0, size.target - line);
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
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: space.x2,
        rowGap,
      }}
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
          drawn={{ width: size.target, height: line }}
          room={ROOM}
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
