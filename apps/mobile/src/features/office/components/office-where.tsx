import type { JSX } from 'react';

import { PlaceMapCard } from '@/features/explore/map-entry';

import type { OfficeBlockProps } from './office-block';
import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * Where the office is: its district on the map, with its name and its level, on one card. It stands
 * under the action card beside a wide page, and else behind its section link.
 */
export function OfficeWhere({ data, t }: Pick<OfficeBlockProps, 'data' | 't'>): JSX.Element {
  return <PlaceMapCard map={data.where} t={t} testID={OFFICE_TEST_IDS.miniMap} />;
}
