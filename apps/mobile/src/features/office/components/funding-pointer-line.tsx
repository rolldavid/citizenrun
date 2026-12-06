import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { FundingPointer } from '@/ui/components/funding-pointer';
import { presentFundingPointer } from '@/ui/present/present-funding';
import type { FundingT } from '@/ui/present/present-funding';

import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * The funding line itself, worded from the funding catalog through the line renderer. It loads on
 * demand with that catalog (funding-pointer-loader.ts), so an office page with no line, and every
 * other route, carries neither.
 */
export function FundingPointerLine({
  item,
  slug,
  t,
}: {
  item: { fundingPointer: { cycle: number | null } | null };
  slug: string;
  t: TFunction;
}): JSX.Element | null {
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
