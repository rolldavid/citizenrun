import type { JSX } from 'react';

import { ElectionOfficeRow } from '@/ui/components/election-office-row';
import { presentElectionOffice } from '@/ui/present/present-election-office';

import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * Whom to ask about running, once in Filing: under the deadline's "Confirm with your election
 * office.", or under the words that say the deadline is not known, on the same card.
 */
export function OfficeElectionOffice({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const words = presentElectionOffice(data.office.electionOffice, t, ctx);
  return words === null ? null : (
    <ElectionOfficeRow
      {...words}
      onOpenContact={data.onOpenContact}
      testID={OFFICE_TEST_IDS.electionOffice}
    />
  );
}
