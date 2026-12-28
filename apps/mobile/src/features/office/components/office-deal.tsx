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
  /** Opens what explains the votes it takes; null on a page that has nothing on it. */
  onOpenVotes: (() => void) | null;
};

const VISIBLE_ISSUES = 3;
const FACT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  columnGap: space.x3,
  minHeight: size.target,
  paddingVertical: space.x1,
};
// A row a target high has room of its own over and under its words: the card gives that much back.
const FACTS: ViewStyle = { marginVertical: -space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const CHIPS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const CHIPS_UNDER: ViewStyle = { ...CHIPS, marginTop: space.x4 };

/**
 * Block 3: what the office can change, on one card: the sentence of its impact, which opens the
 * panel the score is worked out in, and under it the issues the office moves as small chips. What it
 * pays and the votes it takes are the page's first tiles, and are not said again here.
 */
export function OfficeDeal({
  data,
  t,
  ctx,
  onOpenPanel,
  onOpenVotes,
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
        onOpenVotes?.();
      },
    },
    data.depth,
    // Only what nothing above says.
  ).filter(({ id }) => data.sections.deal.includes(id));
  const chips = presentIssueChips(data.office, data.issues, data.singleIssue, t);
  // A selectable issue is always reachable. Only shorten a long list of read-only tags.
  const [expandedOffice, setExpandedOffice] = useState<string | null>(null);
  const expanded = expandedOffice === data.office.id;
  // A list is not folded for one or two more: they are shown at once.
  const canFold = data.singleIssue === null && chips.length > VISIBLE_ISSUES + 2;
  const visible = canFold && !expanded ? chips.slice(0, VISIBLE_ISSUES) : chips;
  if (parts.length === 0 && (data.singleIssue === null || chips.length === 0)) {
    return null;
  }
  return (
    <View>
      <SectionHeader label={t('office:section.deal')} />
      <View testID={OFFICE_TEST_IDS.dealLine}>
        <GroupCard>
          {parts.length === 0 ? null : (
            <View style={FACTS}>
              {parts.map(({ id, text, onPress }) => {
                const row = (
                  <View style={FACT}>
                    <View style={WORDS}>
                      <Text role="bodyStrong">{text}</Text>
                    </View>
                    {onPress === undefined ? null : (
                      <Icon name="chevronRight" size="small" tone="secondary" />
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
          )}
          {chips.length === 0 ? null : (
            <View style={parts.length === 0 ? CHIPS : CHIPS_UNDER}>
              {visible.map((chip) => (
                <IssueChip key={chip.issueId} {...chip} onSurface={true} />
              ))}
              {canFold ? (
                <Chip
                  size="sm"
                  onSurface={true}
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
        </GroupCard>
      </View>
    </View>
  );
}
