import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ElectionOfficeRow } from '@/ui/components/election-office-row';
import { presentElectionOffice } from '@/ui/present/present-election-office';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';

// Nearer to the sentence it belongs to than to what follows.
const PLACE: ViewStyle = { marginTop: space.x2, marginBottom: space.x2 };

/**
 * Whom to ask about running, once in Filing: under the deadline's "Confirm with your election
 * office.", or under the line of what is not known where no deadline is.
 */
export function OfficeElectionOffice({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const words = presentElectionOffice(data.office.electionOffice, t, ctx);
  return words === null ? null : (
    <View style={PLACE}>
      <ElectionOfficeRow
        {...words}
        onOpenContact={data.onOpenContact}
        testID={OFFICE_TEST_IDS.electionOffice}
      />
    </View>
  );
}
