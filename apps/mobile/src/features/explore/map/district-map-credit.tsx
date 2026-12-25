import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';
import { ATTRIBUTION_LINKS } from './map-constants';

/** The gap between the map's card, which may be pressed, and its credit. */
const ROOM = { top: space.x2 };
const UNSEEN: ViewStyle = { opacity: 0 };

/**
 * The row of the credits and the height of one line of it, for the credits and for the place held for
 * them, so that both take the same height. On a narrow column the credits take two lines. The lines
 * stand as far apart as two of the smallest targets do, so that a press on one credit never opens the
 * one under it.
 */
function useCreditRow(): { row: ViewStyle; line: number } {
  const theme = useTheme();
  const layout = useBreakpoint();
  const line = typeRoles.meta.lineHeight * theme.textScale * layout.fontScale;
  return {
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: space.x2,
      rowGap: Math.max(0, size.target - line),
    },
    line,
  };
}

/** The place of the credits before the map is drawn: the same words, unseen, unread and unpressed. */
export function DistrictMapCreditRoom(): JSX.Element {
  const { t } = useTranslation(['explore', 'common']);
  const { row } = useCreditRow();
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
      style={[row, UNSEEN]}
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
  const { row, line } = useCreditRow();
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
    <View testID={testID} style={row}>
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
