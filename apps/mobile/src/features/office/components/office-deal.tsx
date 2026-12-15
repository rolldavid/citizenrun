import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DealLine } from '@/ui/components/deal-line';
import { Chip } from '@/ui/components/chip';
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

const VISIBLE_ISSUES = 3;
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
  // A selectable issue is always reachable. Only shorten a long list of read-only tags.
  const [expandedOffice, setExpandedOffice] = useState<string | null>(null);
  const expanded = expandedOffice === data.office.id;
  const canFold = data.singleIssue === null && chips.length > VISIBLE_ISSUES;
  const visible = canFold && !expanded ? chips.slice(0, VISIBLE_ISSUES) : chips;
  return (
    <View>
      <SectionHeader label={t('office:section.deal')} />
      <DealLine parts={parts} testID={OFFICE_TEST_IDS.dealLine} />
      {chips.length === 0 ? null : (
        <View style={CHIPS}>
          {visible.map((chip) => (
            <IssueChip key={chip.issueId} {...chip} />
          ))}
          {canFold ? (
            <Chip
              size="sm"
              expanded={expanded}
              label={
                expanded
                  ? t('office:issues.fewer')
                  : t('office:issues.all', { count: chips.length })
              }
              onPress={() => {
                setExpandedOffice(expanded ? null : data.office.id);
              }}
              testID={OFFICE_TEST_IDS.issueList}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
