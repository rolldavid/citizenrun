import type { JSX } from 'react';
import type { TFunction } from '@citizenrun/shared';
import { View } from 'react-native';
import { useExploreMapParts } from '@/features/explore/map-entry';
import { useScreenFocused } from '@/lib/navigation';
import { DistrictCard } from '@/ui/components/district-card';
import { miniMapText } from '@/ui/components/mini-map-still';
import { Skeleton } from '@/ui/components/skeleton';
import { space, size } from '@/ui/tokens';
import type { PersonReadyData } from '../view-models/person.types';

export function PersonWhere({
  where,
  t,
}: {
  t: TFunction;
  where: PersonReadyData['where'];
}): JSX.Element | null {
  const focused = useScreenFocused();
  const parts = useExploreMapParts(
    focused && where?.status === 'ready' && where.map.style !== null && where.map.outline !== null,
  );
  if (where === null) return null;
  if (where.status === 'loading')
    return (
      <View style={{ gap: space.x3 }}>
        <Skeleton shape="block" height={size.miniMap} />
        <Skeleton shape="line" lines={2} />
      </View>
    );
  const { district, outline, style, onOpen } = where.map;
  return (
    <DistrictCard
      testID="person.mini-map"
      {...miniMapText(district, t)}
      placeName={district.name}
      onPress={onOpen}
      outline={outline}
      style={style}
      parts={parts}
    />
  );
}
