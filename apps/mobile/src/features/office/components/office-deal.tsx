import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DealLine } from '@/ui/components/deal-line';
import { IssueChip } from '@/ui/components/issue-chip';
import { SectionHeader } from '@/ui/components/section-header';
import { space } from '@/ui/tokens';

import type { OfficePanel } from './office-panels';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentIssueChips } from './present-office';
import { presentDealParts } from './present-office-scores';

export type OfficeDealProps = OfficeBlockProps & {
  /** Moves the page to the effort section with one of its panels open. */
  onOpenPanel: (panel: OfficePanel) => void;
};

const CHIPS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginTop: space.x4,
};

/**
 * Block 3: the deal in whole sentences under its head, then the issues the office moves as small
 * chips. A sentence that states a figure opens what explains it: pay the pay section, impact and
 * the votes to win the panel their score is worked out in.
 */
export function OfficeDeal({ data, t, ctx, onOpenPanel }: OfficeDealProps): JSX.Element {
  const page = useOfficeSheets();
  const parts = presentDealParts(data.office, data.issues, t, ctx, {
    pay: () => {
      page.scrollToBlock('pay');
    },
    impact: () => {
      onOpenPanel('impact');
    },
    votes: () => {
      onOpenPanel('ease');
    },
  });
  const chips = presentIssueChips(data.office, data.issues, data.singleIssue, t);
  return (
    <View>
      <SectionHeader label={t('office:section.deal')} />
      <DealLine parts={parts} testID={OFFICE_TEST_IDS.dealLine} />
      {chips.length === 0 ? null : (
        <View style={CHIPS}>
          {chips.map((chip) => (
            <IssueChip key={chip.issueId} {...chip} />
          ))}
        </View>
      )}
    </View>
  );
}
