import { sentOrNull } from '@citizenrun/shared';
import type { Fact } from '@citizenrun/shared/pages/office-about';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { Skeleton } from '@/ui/components/skeleton';

import { LatePart } from './late-part';
import type { OfficeBlockProps } from './office-block';
import { FactGrid, UNDER } from './office-facts';
import { OFFICE_TEST_IDS } from './office-test-ids';

/** The table of earlier years, which is loaded when the part is opened. */
const payYears = onDemand(() => import('./office-pay-years'));

/**
 * Pay and time in detail: the hours, the benefits, when it meets and what follows from them, then the
 * pay of the years on file. The pay and the term themselves are said higher on the page.
 */
export function OfficePay({
  data,
  rows,
  opener,
  t,
  ctx,
}: OfficeBlockProps & {
  rows: readonly Fact[];
  opener: RefObject<ViewInstance | null>;
}): JSX.Element {
  const years = sentOrNull(data.office.payYears) ?? [];
  return (
    <View>
      {rows.length === 0 ? null : <FactGrid rows={rows} />}
      {years.length === 0 ? null : (
        <View style={rows.length === 0 ? null : UNDER}>
          <LatePart
            source={payYears}
            opener={opener}
            waiting={<Skeleton shape="plainRow" />}
            testID={OFFICE_TEST_IDS.payYears}
          >
            {({ OfficePayYears }) => <OfficePayYears years={years} t={t} ctx={ctx} />}
          </LatePart>
        </View>
      )}
    </View>
  );
}
