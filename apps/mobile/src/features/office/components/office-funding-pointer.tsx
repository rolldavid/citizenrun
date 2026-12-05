import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { FundingPointer } from '@/ui/components/funding-pointer';
import { presentFundingPointer } from '@/ui/present/present-funding';
import type { FundingT } from '@/ui/present/present-funding';

import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * The funding line under a person's row on the office page, inside the row's indent, or nothing for
 * a person who has none. Whether a person has one is the answer's alone: the page adds no rule of
 * its own, so every person with a line reads the same words.
 */
export function OfficeFundingPointer({
  item,
  slug,
  t,
}: {
  item: { fundingPointer: { cycle: number | null } | null } | undefined;
  slug: string | undefined;
  t: TFunction;
}): JSX.Element | null {
  if (item === undefined || slug === undefined) {
    return null;
  }
  // The page's t takes any key as a plain string; the presenter names the catalogs it reads.
  const pointer = presentFundingPointer(item, slug, t as unknown as FundingT);
  if (pointer === null) {
    return null;
  }
  return (
    <View>
      <FundingPointer {...pointer} testID={OFFICE_TEST_IDS.fundingPointer} />
    </View>
  );
}
