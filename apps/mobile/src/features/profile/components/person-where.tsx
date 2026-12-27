import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { miniMapText } from '@/ui/components/mini-map-still';
import { PlaceRow } from '@/ui/components/place-row';
import { Skeleton } from '@/ui/components/skeleton';

import type { PersonReadyData } from '../view-models/person.types';

const TEST_ID = 'person.mini-map';

/**
 * Where the office the page is about is, as one row: its district by its name and its level, which
 * opens it on the map. A row that waits stands while the office is on its way.
 */
export function PersonWhere({
  where,
  t,
}: {
  where: PersonReadyData['where'];
  t: TFunction;
}): JSX.Element | null {
  if (where === null) return null;
  if (where.status === 'loading') {
    return (
      <View testID={`${TEST_ID}-loading`}>
        <Skeleton shape="row" />
      </View>
    );
  }
  const { district, onOpen } = where.map;
  const { levelLabel, approximateText, openLabel } = miniMapText(district, t);
  return (
    <PlaceRow
      placeName={district.name}
      levelLabel={levelLabel}
      approximateText={approximateText}
      openLabel={openLabel}
      onPress={onOpen}
      testID={TEST_ID}
    />
  );
}
