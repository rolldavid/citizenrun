import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { rule, space } from '@/ui/tokens';

import { Button } from './button';
import { CampaignMoney } from './campaign-money';
import type { CampaignMoneyProps } from './campaign-money';
import { CampaignTotals } from './campaign-totals';
import type { CampaignTotalsProps } from './campaign-totals';
import { FactTile } from './fact-tile';
import { FactTiles } from './fact-tiles';
import { GiftFigures } from './gift-figures';
import type { GiftFiguresProps } from './gift-figures';
import { GroupCard } from './group-card';
import { MoneyGroupHeading } from './money-group-heading';
import { MoneyRow } from './money-row';
import type { MoneyRowProps } from './money-row';
import { Notice } from './notice';
import { OutsideTotals } from './outside-totals';
import type { OutsideTotalsProps } from './outside-totals';
import { ProfileDisclosure } from './profile-details';
import { Rule } from './rule';
import { Skeleton } from './skeleton';
import { Text } from './text';

/** One figure of a period, as it was sent: its label and the amount. */
export type FundingFigure = {
  id: 'committees' | 'individuals';
  label: string;
  value: string;
  testID: string;
};

export type FundingPeriodProps = {
  /**
   * The campaign at a glance: what was raised, spent and left, with the rest behind it. Null or
   * absent for a period that was sent no total.
   */
  glance?: CampaignTotalsProps | null;
  /** Where the money came from, for a period whose total is only said in a sentence. */
  parts?: readonly FundingFigure[];
  totals: readonly {
    id:
      | 'raised'
      | 'noCommitteeMoney'
      | 'typeBreakdown'
      | 'typeBreakdownRow'
      | 'registrantTotal'
      | 'individualsTotal'
      | 'platformTotal'
      | 'stateSummary';
    text: string;
    /** In the secondary caption: a line that stands under another. */
    quiet: boolean;
    testID: string | null;
  }[];
  /** Shares what was raised, at the head of its block; nothing where no such amount was sent. */
  share?: ReactElement | null;
  /** The one line of a period that is not covered; then no group of the period is drawn. */
  coverageLine: string | null;
  /** The period that line is of, over it. */
  coverageLabel?: string | null;
  /** Small donors, gifts, the average and the median. */
  gifts?: GiftFiguresProps | null;
  /** What the campaign spent and had left, and the person's own money in it. */
  campaign?: CampaignMoneyProps | null;
  /** The way to every campaign on record, under the amounts the period leads with. */
  historyLink?: { label: string; onPress: () => void; testID: string } | null;
  /** What others spent for and against the person: never part of the figures above it. */
  outside?: OutsideTotalsProps | null;
  /**
   * The rows of what others spent, right under its totals. A period's coverage line does not speak
   * for them.
   */
  outsideGroups?: FundingPeriodProps['groups'];
  /** Where the period's money comes from, drawn as given under the totals; nothing without it. */
  sources?: ReactElement | null;
  /**
   * Groups that belong to the scope and to no one period: drawn after the period's own, and still
   * drawn when the period is not covered.
   */
  scopeGroups?: readonly FundingPeriodProps['groups'][number][];
  groups: readonly {
    id: string;
    /** `sentence`: a heading sent as a sentence; false: a short label. */
    heading: { text: string; sentence: boolean };
    /** What the bars of the rows compare; null or absent where no row has one. */
    barNote?: string | null;
    rows: readonly MoneyRowProps[];
    /**
     * The places, from 0, of the rows that begin a part of the group, as a purpose's subtotal
     * begins its payments: room stands over such a row in place of a rule.
     */
    parts?: readonly number[];
    /** When opened from a topic line: the note under the named committees' rows. */
    topicRows?: { note: string } | null;
    showAll: { label: string; onPress: () => void } | null;
    /** While "Show all" is open. */
    more: {
      status: 'idle' | 'loading' | 'failed' | 'end';
      moreLabel: string;
      fewerLabel: string;
      onMore: () => void;
      onFewer: () => void;
      onRetry: () => void;
    } | null;
    partTestIDs: {
      showAll: string;
      showMore: string;
      showFewer: string;
      topicRows?: string;
    };
    testID: string;
  }[];
  testID: string;
};

type Total = FundingPeriodProps['totals'][number];
type Group = FundingPeriodProps['groups'][number];

// The totals, then each group, the same room between them all.
const PERIOD: ViewStyle = { gap: space.x6 };
const TOTALS: ViewStyle = { gap: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const FIGURES: ViewStyle = { gap: space.x2 + space.pip };
/** The most characters of an amount that stands in half a row on a phone. */
const HALF_MAX = 9;
// The room between two rows, and over a row that begins a part of its group.
const ROW: ViewStyle = { marginTop: space.x2 };
const PART: ViewStyle = { marginTop: space.x4 };
const CONTROLS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
  marginTop: space.x2,
};
// A quiet button keeps room beside its words; without it they start where the figures do.
const LINK: ViewStyle = { alignItems: 'flex-start', marginLeft: -space.x2 };
const BAR_NOTE: ViewStyle = { marginBottom: space.x2 };
const OUTSIDE: ViewStyle = { gap: space.x4 };
const WAITING: ViewStyle = { paddingVertical: space.x3 };
const FAILED: ViewStyle = { marginTop: space.x2 };
// What opening a group says is heard, not seen: one point of room, with nothing drawn outside it.
const SAID: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};

/** One line of the period's totals. */
function TotalLine({ total }: { total: Total }): JSX.Element {
  return (
    <View testID={total.testID ?? undefined}>
      {total.quiet ? (
        <Text role="caption" tone="secondary" selectable={true}>
          {total.text}
        </Text>
      ) : (
        <Text role="body" selectable={true}>
          {total.text}
        </Text>
      )}
    </View>
  );
}

/** Where the money came from, each amount as it was sent. */
function Parts({ parts }: { parts: readonly FundingFigure[] }): JSX.Element {
  // A long amount takes the whole row, so it never breaks inside a number.
  const wide = parts.length === 1 || parts.some(({ value }) => value.length > HALF_MAX);
  return (
    <FactTiles>
      {parts.map(({ id, label, value, testID }) => (
        <FactTile
          key={id}
          label={label}
          value={{ text: value, about: false }}
          valueRole="numeral"
          line={null}
          form={wide ? 'wide' : 'plain'}
          testID={testID}
        />
      ))}
    </FactTiles>
  );
}

/** Two groups of bars in the place of the rows that are loading; each says that it is loading. */
function WaitingRows(): JSX.Element {
  return (
    <View>
      <Rule variant="soft" />
      <View style={WAITING}>
        <Skeleton shape="line" lines={3} />
      </View>
      <Rule variant="soft" />
      <View style={WAITING}>
        <Skeleton shape="line" lines={3} />
      </View>
    </View>
  );
}

/**
 * One group: its heading, its rows as a list named by the heading, and its paging. A
 * group that belongs to a scope and to no period is drawn with it where no period is.
 */
export function FundingGroup({ group }: { group: Group }): JSX.Element {
  const { t } = useTranslation('common');
  // The sentence of "Show all", kept from the press that opened the group, for the status below.
  const [opened, setOpened] = useState<string | null>(null);
  const { heading, barNote, rows, parts, topicRows, showAll, more, partTestIDs } = group;
  return (
    <View testID={group.testID}>
      <MoneyGroupHeading text={heading.text} sentence={heading.sentence} level={3} />
      {barNote === null || barNote === undefined ? null : (
        <View style={BAR_NOTE}>
          <Text role="caption" tone="secondary">
            {barNote}
          </Text>
        </View>
      )}
      {rows.length === 0 ? null : (
        <View role="list" aria-label={heading.text}>
          {rows.map((row, index) => {
            // A part of the group begins with more room over it than the rows keep between them.
            const begins = parts?.includes(index) === true;
            return (
              <View
                key={row.testID}
                role="listitem"
                style={index === 0 ? null : begins ? PART : ROW}
              >
                <MoneyRow {...row} />
              </View>
            );
          })}
        </View>
      )}
      {topicRows === null || topicRows === undefined ? null : (
        <View style={UNDER} testID={partTestIDs.topicRows ?? `${group.testID}-topic-rows`}>
          <Text role="caption" tone="secondary">
            {topicRows.note}
          </Text>
        </View>
      )}
      {more !== null && more.status === 'loading' ? <WaitingRows /> : null}
      {more !== null && more.status === 'failed' ? (
        <View style={FAILED}>
          <Notice
            kind="error"
            text={t('states.errorTitle')}
            action={{
              label: t('ui.retry'),
              onPress: more.onRetry,
              testID: `${partTestIDs.showMore}-retry`,
            }}
          />
        </View>
      ) : null}
      {more === null ? (
        showAll === null ? null : (
          <View style={CONTROLS}>
            <Button
              variant="secondary"
              size="sm"
              label={showAll.label}
              onPress={() => {
                setOpened(showAll.label);
                showAll.onPress();
              }}
              testID={partTestIDs.showAll}
            />
          </View>
        )
      ) : (
        <View style={CONTROLS}>
          {more.status === 'idle' ? (
            <Button
              variant="secondary"
              size="sm"
              label={more.moreLabel}
              onPress={more.onMore}
              testID={partTestIDs.showMore}
            />
          ) : null}
          <Button
            variant="quiet"
            size="sm"
            label={more.fewerLabel}
            onPress={() => {
              setOpened(null);
              more.onFewer();
            }}
            testID={partTestIDs.showFewer}
          />
        </View>
      )}
      {/* Opening a group is said to a screen reader as a status that waits its turn. */}
      <View style={SAID} role="status" aria-live="polite" pointerEvents="none">
        {more === null || opened === null ? null : <Text role="caption">{opened}</Text>}
      </View>
    </View>
  );
}

/**
 * C-FundingPeriod: one two-year period of a person's funding. It leads with the campaign at a glance:
 * what was raised, spent and left, with where it came from one press away; then what
 * it was spent on; then the other totals as
 * sentences in the order given, then its groups: a heading, a card for each row, and "Show all" with
 * its paging. A period with no report draws its one line and no such group. Where the money comes from stands under the totals, as it is
 * given. The groups of the scope follow the period's own. What others spent comes last, its totals
 * right over its rows, so money received and money spent by others never alternate. Nothing is
 * summed, sorted or moved between groups, and a group has no total.
 */
export function FundingPeriod({
  glance = null,
  parts = [],
  share = null,
  totals,
  coverageLine,
  coverageLabel = null,
  gifts = null,
  campaign = null,
  historyLink = null,
  outside = null,
  outsideGroups = [],
  sources,
  scopeGroups,
  groups,
  testID,
}: FundingPeriodProps): JSX.Element {
  // A period that is not covered draws no group of its own; the scope's groups do not depend on it.
  const shown = [...(coverageLine === null ? groups : []), ...(scopeGroups ?? [])];
  // The row a link names stays in the open. Only a period with totals is summarized.
  const preview =
    (glance !== null || parts.length > 0 || totals.length > 0) &&
    shown.length > 0 &&
    shown.every((group) => group.rows.every((row) => !row.focused));
  const toHistory =
    historyLink === null ? null : (
      <View style={LINK}>
        <Button variant="quiet" size="sm" {...historyLink} />
      </View>
    );
  const leads = glance !== null || parts.length > 0 || gifts !== null || campaign !== null;
  const details = shown.map((group) => <FundingGroup key={group.id} group={group} />);
  return (
    <View style={PERIOD} testID={testID}>
      {!leads ? null : (
        <View style={FIGURES}>
          {glance === null ? null : <CampaignTotals {...glance} share={share} />}
          {parts.length === 0 ? null : <Parts parts={parts} />}
          {toHistory}
          {gifts === null ? null : <GiftFigures {...gifts} />}
          {campaign === null ? null : <CampaignMoney {...campaign} />}
        </View>
      )}
      {totals.length === 0 ? null : (
        <GroupCard>
          <View style={TOTALS}>
            {totals.map((total, index) => (
              <TotalLine key={index} total={total} />
            ))}
          </View>
        </GroupCard>
      )}
      {coverageLine === null ? null : (
        <View>
          {coverageLabel === null ? null : (
            <Text role="label" selectable={true}>
              {coverageLabel}
            </Text>
          )}
          <Text role="body" selectable={true}>
            {coverageLine}
          </Text>
        </View>
      )}
      {/* With no amount to stand under, the way to the other campaigns follows the period's words. */}
      {leads ? null : toHistory}
      {coverageLine !== null || sources === undefined ? null : sources}
      {preview ? (
        <ProfileDisclosure kind="funding">
          <View style={PERIOD}>{details}</View>
        </ProfileDisclosure>
      ) : (
        details
      )}
      {outside === null && outsideGroups.length === 0 ? null : (
        <View style={OUTSIDE}>
          {outside === null ? null : <OutsideTotals {...outside} />}
          {outsideGroups.map((group) => (
            <FundingGroup key={group.id} group={group} />
          ))}
        </View>
      )}
    </View>
  );
}
