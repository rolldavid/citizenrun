import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Chip } from '@/ui/components/chip';
import { GroupCard } from '@/ui/components/group-card';
import { Icon } from '@/ui/components/icon';
import { IssueChip } from '@/ui/components/issue-chip';
import { Pressable } from '@/ui/components/pressable';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import type { OfficePanel } from './office-panels';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentIssueChips } from './present-office';
import { presentDealParts } from './present-office-scores';

export type OfficeDealProps = OfficeBlockProps & {
  /** Moves the page to the effort section with one of its panels open. */
  onOpenPanel: (panel: OfficePanel) => void;
  /** Moves the page to "What it takes to win"; null on a page that draws no such block. */
  onOpenWin: (() => void) | null;
};

const VISIBLE_ISSUES = 3;
const FACT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  columnGap: space.x2 + space.pip,
  minHeight: size.target,
  paddingVertical: space.x1,
};
// A row a target high has room of its own over and under its words: the card gives that much back.
const FACTS: ViewStyle = { marginVertical: -space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const CHIPS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginTop: space.x4,
};

/**
 * Block 3: the deal in whole sentences under its head, only those the page can write, then the issues
 * the office moves as small chips. A sentence that states a figure opens what explains it: pay the pay section, impact the
 * panel its score is worked out in, the votes to win the block that says what winning takes (the
 * Ease panel on a page without that block), and electoral votes the block that says how the
 * office is won.
 */
export function OfficeDeal({
  data,
  t,
  ctx,
  onOpenPanel,
  onOpenWin,
}: OfficeDealProps): JSX.Element | null {
  const page = useOfficeSheets();
  const parts = presentDealParts(
    data.office,
    data.issues,
    t,
    ctx,
    {
      pay: () => {
        page.scrollToBlock('pay');
      },
      impact: () => {
        onOpenPanel('impact');
      },
      votes: () => {
        if (onOpenWin === null) {
          onOpenPanel('ease');
        } else {
          onOpenWin();
        }
      },
      electoral: () => {
        page.scrollToBlock('electoral');
      },
    },
    data.depth,
    // A sentence whose value nobody knows is not written.
  ).filter(({ id }) => data.sections.deal.includes(id));
  const chips = presentIssueChips(data.office, data.issues, data.singleIssue, t);
  // A selectable issue is always reachable. Only shorten a long list of read-only tags.
  const [expandedOffice, setExpandedOffice] = useState<string | null>(null);
  const expanded = expandedOffice === data.office.id;
  const canFold = data.singleIssue === null && chips.length > VISIBLE_ISSUES;
  const visible = canFold && !expanded ? chips.slice(0, VISIBLE_ISSUES) : chips;
  if (parts.length === 0 && data.singleIssue === null) {
    return null;
  }
  return (
    <View>
      <SectionHeader label={t('office:section.deal')} />
      {parts.length === 0 ? null : (
        <View testID={OFFICE_TEST_IDS.dealLine}>
          <GroupCard>
            <View style={FACTS}>
              {parts.map(({ id, text, onPress }) => {
                const row = (
                  <View style={FACT}>
                    <Icon name="check" tone="brand" size="medium" />
                    <View style={WORDS}>
                      <Text role="body">{text}</Text>
                    </View>
                    {onPress === undefined ? null : (
                      <Icon name="chevronRight" size="medium" tone="secondary" />
                    )}
                  </View>
                );
                return onPress === undefined ? (
                  <View key={id}>{row}</View>
                ) : (
                  <Pressable
                    key={id}
                    role="button"
                    label={text}
                    hint={t('common:ui.deal.opensInputs')}
                    onPress={onPress}
                    radius={radius.small}
                    testID={`${OFFICE_TEST_IDS.dealLine}-${id}`}
                  >
                    {row}
                  </Pressable>
                );
              })}
            </View>
          </GroupCard>
        </View>
      )}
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
