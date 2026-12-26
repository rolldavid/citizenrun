import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { trackFundingOf } from '@/lib/view-models/listed-money';
import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';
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
  underFigures,
  t,
}: {
  item: {
    fundingPointer: { cycle: number | null } | null;
    person: { name: string };
  } & MaybeTrackRecord;
  slug: string;
  underFigures: boolean;
  t: TFunction;
}): JSX.Element | null {
  // The page's t takes any key as a plain string; the presenter names the catalogs it reads.
  const pointer = presentFundingPointer(
    item,
    slug,
    t as unknown as FundingT,
    // Their own money stands right above and says what is known, so the line only opens the page.
    trackFundingOf(item) === null ? null : item.person.name,
  );
  if (pointer === null) {
    return null;
  }
  return (
    <View>
      <FundingPointer
        {...pointer}
        underFigures={underFigures}
        testID={OFFICE_TEST_IDS.fundingPointer}
      />
    </View>
  );
}
