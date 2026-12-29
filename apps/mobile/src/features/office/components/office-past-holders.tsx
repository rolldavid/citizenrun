import { formatNumber } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX } from 'react';
import type { ViewInstance } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { Disclosure } from '@/ui/components/disclosure';
import { Skeleton } from '@/ui/components/skeleton';

import { LatePart } from './late-part';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';

/** The list, which is asked for when somebody opens it. */
const pastList = onDemand(() => import('./office-past-list'));

/**
 * Who held the office before (D-1166): one closed line under who holds it now, with how many terms
 * are on file, which opens the list. One person can have held it twice, so terms are counted and
 * not people. The page draws it only where somebody is on file.
 */
export function OfficePastHolders({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const opener = useRef<ViewInstance>(null);
  const { total } = data.pastHolders;
  const label = t('office:past.titled', {
    count: total,
    total: formatNumber(total, ctx.locale),
  });
  return (
    <Disclosure
      // The words stay the same: what the control does is said by its mark and its state.
      labels={{ open: label, close: label }}
      icon="clock"
      quiet={true}
      controlRef={opener}
      testID={OFFICE_TEST_IDS.pastHolders}
    >
      <LatePart
        source={pastList}
        opener={opener}
        waiting={<Skeleton shape="plainRow" />}
        testID={OFFICE_TEST_IDS.pastHolders}
      >
        {({ OfficePastList }) => <OfficePastList data={data} t={t} ctx={ctx} />}
      </LatePart>
    </Disclosure>
  );
}
