import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { trackRecordOf } from '@/lib/view-models/listed-money';
import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';
import { RecordPointer } from '@/ui/components/record-pointer';
import { presentRecordPointer } from '@/ui/present/present-record';
import type { RecordT } from '@/ui/present/present-record';

import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * The voting-record line itself, worded from the record catalog through the line renderer. It loads
 * on demand with that catalog (record-pointer-loader.ts), so an office page with no line, and every
 * other route, carries neither.
 */
export function RecordPointerLine({
  item,
  slug,
  t,
}: {
  item: {
    recordPointer: { countedVotes: number; issuesCounted: number | null } | null;
  } & MaybeTrackRecord;
  slug: string;
  t: TFunction;
}): JSX.Element | null {
  // The page's t takes any key as a plain string; the presenter names the catalogs it reads.
  const pointer = presentRecordPointer(item, slug, t as unknown as RecordT);
  if (pointer === null) {
    return null;
  }
  return (
    <View>
      <RecordPointer
        {...pointer}
        underFigures={trackRecordOf(item) !== null}
        testID={OFFICE_TEST_IDS.recordPointer}
      />
    </View>
  );
}
