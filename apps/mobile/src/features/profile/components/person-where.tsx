import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import { PlaceMapCard, PlaceMapCardLoading } from '@/features/explore/map-entry';

import type { PersonReadyData } from '../view-models/person.types';

const TEST_ID = 'person.mini-map';

/**
 * Where the office the page is about is: its district on the map, on one card that opens it in
 * Explore. A block of the card's own height stands while the office is on its way.
 */
export function PersonWhere({
  where,
  t,
}: {
  where: PersonReadyData['where'];
  t: TFunction;
}): JSX.Element | null {
  if (where === null) return null;
  if (where.status === 'loading') return <PlaceMapCardLoading testID={`${TEST_ID}-loading`} />;
  return <PlaceMapCard map={where.map} t={t} testID={TEST_ID} />;
}
