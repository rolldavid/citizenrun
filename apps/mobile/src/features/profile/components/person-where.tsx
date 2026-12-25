import type { TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DistrictMapCreditRoom, useExploreMapParts } from '@/features/explore/map-entry';
import { useScreenFocused } from '@/lib/navigation';
import { MapCard } from '@/ui/components/map-card';
import type { MapCardProps } from '@/ui/components/map-card';
import { miniMapText } from '@/ui/components/mini-map-still';
import { Skeleton } from '@/ui/components/skeleton';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import type { PersonReadyData } from '../view-models/person.types';

/** The id of the map card, and of its parts after a hyphen. */
const TEST_ID = 'person.mini-map';
/** The loading block is as tall as the card: its picture, the line under it and the credit. */
const LOADING: ViewStyle = { gap: space.x2 };
const CARD_HEIGHT = size.mapCard + size.target;

type Ready = Extract<PersonReadyData['where'], { status: 'ready' }>;
type MapStatus = 'loading' | 'ready' | 'unsupported' | 'error';

/** The card with the live map over its shape, once the map has loaded and while the page is seen. */
function WhereCard({
  where,
  still,
  styleUrl,
  t,
}: {
  where: Ready;
  still: boolean;
  /** The map's own style for the theme; null where there is no map to draw. */
  styleUrl: string | null;
  t: TFunction;
}): JSX.Element {
  const focused = useScreenFocused();
  const { district, outline, style, onOpen } = where.map;
  const parts = useExploreMapParts(focused && style !== null && outline !== null);
  const [status, setStatus] = useState<MapStatus>('loading');
  const { mapAlt, levelLabel, approximateText, openLabel } = miniMapText(district, t);
  const card: MapCardProps = {
    outline,
    placeName: district.name,
    level: district.level,
    levelLabel,
    approximateText,
    openLabel,
    onPress: onOpen,
    creditRoom: outline === null ? null : <DistrictMapCreditRoom />,
    testID: TEST_ID,
  };
  const failed = status === 'error' || status === 'unsupported';
  if (
    still ||
    !focused ||
    parts === null ||
    style === null ||
    styleUrl === null ||
    outline === null ||
    failed
  ) {
    return <MapCard {...card} />;
  }
  return (
    <MapCard
      {...card}
      map={
        <parts.DistrictMap
          outline={outline}
          level={district.level}
          styleUrl={styleUrl}
          sources={style.sources}
          testID={`${TEST_ID}-map`}
          accessibilityLabel={mapAlt ?? district.name}
          onStateChange={setStatus}
        />
      }
      mapReady={status === 'ready'}
      credit={<parts.DistrictMapCredit testID={`${TEST_ID}-credit`} />}
    />
  );
}

/**
 * Where the office the page is about is: its district on a map in the color of its level, which
 * opens it in Explore. A block of the card's own height stands while the office is on its way.
 */
export function PersonWhere({
  where,
  still,
  t,
}: {
  where: PersonReadyData['where'];
  /** The page is about to be laid out again: the shape stands alone, so a live map starts once. */
  still: boolean;
  t: TFunction;
}): JSX.Element | null {
  const theme = useTheme();
  if (where === null) return null;
  if (where.status === 'loading') {
    return (
      <View style={LOADING} testID={`${TEST_ID}-loading`}>
        <Skeleton shape="block" height={CARD_HEIGHT} />
        <DistrictMapCreditRoom />
      </View>
    );
  }
  const { district, outline, style } = where.map;
  const styleUrl =
    style === null ? null : theme.name === 'dark' ? style.styleUrlDark : style.styleUrl;
  // Another district, and another theme, starts with its own still.
  return (
    <WhereCard
      key={`${styleUrl ?? ''}:${district.name}:${outline?.svg ?? ''}`}
      where={where}
      still={still}
      styleUrl={styleUrl}
      t={t}
    />
  );
}
