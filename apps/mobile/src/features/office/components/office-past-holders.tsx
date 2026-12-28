import { formatNumber } from '@citizenrun/shared';
import { Suspense, lazy } from 'react';
import type { JSX } from 'react';

import { Disclosure } from '@/ui/components/disclosure';
import { Skeleton } from '@/ui/components/skeleton';

import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';

// The list is asked for when somebody opens it.
const PastList = lazy(() =>
  import('./office-past-list').then((parts) => ({ default: parts.OfficePastList })),
);

/**
 * Who held the office before (D-1166): one closed line under who holds it now, with how many there
 * are, which opens the list. The page draws it only where somebody is on file.
 */
export function OfficePastHolders({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const label = t('office:past.titled', {
    total: formatNumber(data.pastHolders.total, ctx.locale),
  });
  return (
    <Disclosure
      // The words stay the same: what the control does is said by its mark and its state.
      labels={{ open: label, close: label }}
      icon="clock"
      quiet={true}
      testID={OFFICE_TEST_IDS.pastHolders}
    >
      <Suspense fallback={<Skeleton shape="plainRow" />}>
        <PastList data={data} t={t} ctx={ctx} />
      </Suspense>
    </Disclosure>
  );
}
