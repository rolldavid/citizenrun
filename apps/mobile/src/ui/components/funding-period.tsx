import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { GroupCard } from './group-card';
import { WordSpace } from './fact-row';
import { Link } from './link';
import { MoneyGroupHeading } from './money-group-heading';
import { MoneyRow } from './money-row';
import type { MoneyRowProps } from './money-row';
import { Notice } from './notice';
import { ProfileDisclosure } from './profile-details';
import { Rule } from './rule';
import { Skeleton } from './skeleton';
import { Text } from './text';
import { UnderReview } from './under-review';

export type FundingPeriodProps = {
  totals: readonly {
    id:
      | 'raised'
      | 'noCommitteeMoney'
      | 'typeBreakdown'
      | 'typeBreakdownRow'
      | 'registrantTotal'
      | 'individualsTotal'
      | 'platformTotal'
      | 'stateSummary'
      | 'stateAsFiled';
    text: string;
    /** In the secondary caption: a line that stands under another. */
    quiet: boolean;
    report: ReportControl;
    /** A held line: the under-review notice with `text`, in the line's place. */
    underReview: boolean;
    testID: string | null;
    reportTestID: string | null;
  }[];
  /** The one line of a period that is not covered; then no group of the period is drawn. */
  coverageLine: string | null;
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
    rows: readonly MoneyRowProps[];
    /**
     * The places, from 0, of the rows that begin a part of the group, as a purpose's subtotal
     * begins its payments: room stands over such a row in place of a rule.
     */
    parts?: readonly number[];
    siteLink: { label: string; host: string; url: string; testID: string } | null;
    /** The one "none" a group may carry, as it was sent. */
    noneLine: { text: string; report: ReportControl; underReview: boolean } | null;
    /** A check that could not be made: not a "none", and not reportable. */
    uncheckedLine: string | null;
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
      noneLine: string;
      noneReport: string;
      unchecked: string;
      topicRows?: string;
    };
    testID: string;
  }[];
  testID: string;
};

type Total = FundingPeriodProps['totals'][number];
type Group = FundingPeriodProps['groups'][number];

/** The id of the notice that stands in a held item's place in the Funding section. */
const UNDER_REVIEW_ID = 'funding.under-review';

// The totals, then each group, the same room between them all.
const PERIOD: ViewStyle = { gap: space.x6 };
const TOTALS: ViewStyle = { gap: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
// The room over a row that begins a part of its group.
const PART: ViewStyle = { marginTop: space.x4 };
const LINE: ViewStyle = { paddingVertical: space.x3 };
const CONTROLS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
  marginTop: space.x2,
};
const WAITING: ViewStyle = { paddingVertical: space.x3 };
const FAILED: ViewStyle = { marginTop: space.x2 };
// What opening a group says is heard, not seen: one point of room, with nothing drawn outside it.
const SAID: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};

/**
 * A report control as a quiet small button: a press, a link to the correction form, or, offline,
 * the disabled button no press reaches.
 */
function ReportButton({
  report,
  testID,
}: {
  report: NonNullable<ReportControl>;
  testID: string;
}): JSX.Element {
  if ('disabled' in report) {
    return (
      <Button variant="quiet" size="sm" label={report.label} disabled={true} testID={testID} />
    );
  }
  return 'href' in report ? (
    <Button variant="quiet" size="sm" label={report.label} href={report.href} testID={testID} />
  ) : (
    <Button
      variant="quiet"
      size="sm"
      label={report.label}
      onPress={report.onPress}
      testID={testID}
    />
  );
}

/** One line of the period's totals, with its report control under it. */
function TotalLine({ total, reportTestID }: { total: Total; reportTestID: string }): JSX.Element {
  if (total.underReview) {
    return (
      <View testID={total.testID ?? undefined}>
        <UnderReview text={total.text} testID={UNDER_REVIEW_ID} />
      </View>
    );
  }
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
      {total.report === null ? null : (
        <View style={UNDER}>
          <ReportButton report={total.report} testID={reportTestID} />
        </View>
      )}
    </View>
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
 * One group: its heading, its rows as a list named by the heading, its line and its paging. A
 * group that belongs to a scope and to no period is drawn with it where no period is.
 */
export function FundingGroup({ group }: { group: Group }): JSX.Element {
  const { t } = useTranslation('common');
  // The sentence of "Show all", kept from the press that opened the group, for the status below.
  const [opened, setOpened] = useState<string | null>(null);
  const {
    heading,
    rows,
    parts,
    siteLink,
    noneLine,
    uncheckedLine,
    topicRows,
    showAll,
    more,
    partTestIDs,
  } = group;
  return (
    <View testID={group.testID}>
      <MoneyGroupHeading text={heading.text} sentence={heading.sentence} level={3} />
      {rows.length === 0 ? null : (
        <View role="list" aria-label={heading.text}>
          {rows.map((row, index) => {
            // A part of the group begins with room over it; every other row with a soft rule.
            const begins = index > 0 && parts?.includes(index) === true;
            return (
              <View key={row.testID} role="listitem" style={begins ? PART : null}>
                {index === 0 || begins ? null : <Rule variant="soft" />}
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
      {noneLine === null ? null : noneLine.underReview ? (
        <View style={LINE} testID={partTestIDs.noneLine}>
          <UnderReview text={noneLine.text} testID={UNDER_REVIEW_ID} />
        </View>
      ) : (
        <View style={LINE} testID={partTestIDs.noneLine}>
          <Text role="body" selectable={true}>
            {noneLine.text}
          </Text>
          {noneLine.report === null ? null : (
            <View style={UNDER}>
              <ReportButton report={noneLine.report} testID={partTestIDs.noneReport} />
            </View>
          )}
        </View>
      )}
      {uncheckedLine === null ? null : (
        <View style={LINE} testID={partTestIDs.unchecked}>
          <Text role="body" selectable={true}>
            {uncheckedLine}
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
      {siteLink === null ? null : (
        <View style={{ marginTop: space.x3 }}>
          <Link
            external={true}
            variant="inline"
            href={siteLink.url}
            // Named by every word it shows: the label, then the site it opens.
            label={`${siteLink.label} ${siteLink.host}`}
            testID={siteLink.testID}
          >
            <View style={{ minHeight: size.target, justifyContent: 'center', gap: space.x1 }}>
              <Text role="body">{siteLink.label}</Text>
              {/* The space keeps the text of the link reading as its name does. */}
              <WordSpace />
              <Text role="meta" tone="secondary">
                {siteLink.host}
              </Text>
            </View>
          </Link>
        </View>
      )}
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
 * C-FundingPeriod: one two-year period of a person's funding. Its totals as sentences, each in the
 * order given, then its groups: a heading, the rows split by soft rules, the one line a group may
 * carry, and "Show all" with its paging. A period that is not covered draws its one line and no
 * group of its own. Where the money comes from stands under the totals, as it is given. The groups
 * of the scope follow the period's own. Nothing is summed, sorted or moved between groups, and a
 * group has no total.
 */
export function FundingPeriod({
  totals,
  coverageLine,
  sources,
  scopeGroups,
  groups,
  testID,
}: FundingPeriodProps): JSX.Element {
  // A period that is not covered draws no group of its own; the scope's groups do not depend on it.
  const shown = [...(coverageLine === null ? groups : []), ...(scopeGroups ?? [])];
  // Keep direct links and held filings visible. Only summarize a period with totals.
  const preview =
    totals.length > 0 &&
    shown.length > 0 &&
    shown.every(
      (group) =>
        group.uncheckedLine === null &&
        !group.noneLine?.underReview &&
        group.rows.every((row) => !row.focused && !row.underReview),
    );
  const details = shown.map((group) => <FundingGroup key={group.id} group={group} />);
  return (
    <View style={PERIOD} testID={testID}>
      {totals.length === 0 ? null : (
        <GroupCard>
          <View style={TOTALS}>
            {totals.map((total, index) => (
              <TotalLine
                key={index}
                total={total}
                reportTestID={total.reportTestID ?? `${testID}-report-${String(index)}`}
              />
            ))}
          </View>
        </GroupCard>
      )}
      {coverageLine === null ? null : (
        <Text role="body" selectable={true}>
          {coverageLine}
        </Text>
      )}
      {coverageLine !== null || sources === undefined ? null : sources}
      {preview ? (
        <ProfileDisclosure kind="funding">
          <View style={PERIOD}>{details}</View>
        </ProfileDisclosure>
      ) : (
        details
      )}
    </View>
  );
}
