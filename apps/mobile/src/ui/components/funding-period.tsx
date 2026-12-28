import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { radius, rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { CampaignMoney } from './campaign-money';
import type { CampaignMoneyProps } from './campaign-money';
import { FactTile } from './fact-tile';
import { FactTiles } from './fact-tiles';
import { WordSpace } from './fact-row';
import { GiftFigures } from './gift-figures';
import type { GiftFiguresProps } from './gift-figures';
import { GradientFill } from './gradient-fill';
import { GroupCard } from './group-card';
import { Link } from './link';
import { MoneyGroupHeading } from './money-group-heading';
import { MoneyRow } from './money-row';
import type { MoneyRowProps } from './money-row';
import { Notice } from './notice';
import { OutsideTotals } from './outside-totals';
import type { OutsideTotalsProps } from './outside-totals';
import { ProfileDisclosure } from './profile-details';
import { Rule } from './rule';
import { Skeleton } from './skeleton';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Tag } from './tag';
import { Text } from './text';
import { UnderReview } from './under-review';

/** One figure of a period, as it was sent: its label, the amount, and the words that qualify it. */
export type FundingFigure = {
  label: string;
  /** Null reads "not known yet". */
  value: string | null;
  /** The sentence the amount was sent in, and the date its reports run through. */
  lines: readonly string[];
  testID: string | null;
};

export type FundingPeriodProps = {
  /**
   * The amounts the period leads with: what was raised, then where it came from. Null or absent for
   * a period that was sent no such amount.
   */
  figures?: {
    total: FundingFigure | null;
    parts: readonly (FundingFigure & { id: 'committees' | 'individuals' })[];
  } | null;
  totals: readonly {
    id:
      | 'raised'
      | 'totalsConflict'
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
  /** Shares what was raised, at the head of its tile; nothing where no such amount was sent. */
  share?: ReactElement | null;
  /** The one line of a period that is not covered; then no group of the period is drawn. */
  coverageLine: string | null;
  /** The period that line is of, over it. */
  coverageLabel?: string | null;
  /** The page behind that line. */
  coverageLink?: SourceLineProps | null;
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
  /** The filings the period's figures were read from. */
  source?: SourceLineProps | null;
  /** That the reports' own summary pages state the same total, with their page. */
  agrees?: SourceLineProps | null;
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
const FIGURES: ViewStyle = { gap: space.x2 + space.pip };
// Over the end of the tile's first line, which its short label leaves free.
const SHARE: ViewStyle = { position: 'absolute', top: space.x2, right: space.x2 };
const RAISED: ViewStyle = {
  borderRadius: radius.row,
  overflow: 'hidden',
  paddingVertical: space.x3 + space.pip,
  paddingHorizontal: space.x3 + space.pip,
};
const RAISED_LINE: ViewStyle = { marginTop: space.x1, alignItems: 'flex-start' };
/** The most characters of an amount that stands in its larger size, and in half a row, on a phone. */
const LARGE_MAX = 11;
const HALF_MAX = 9;
// The room between two rows, and over a row that begins a part of its group.
const ROW: ViewStyle = { marginTop: space.x2 };
const PART: ViewStyle = { marginTop: space.x4 };
const LINE: ViewStyle = { paddingVertical: space.x3 };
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

/** What was raised, on the wash: the label, the amount in number type and its whole sentence. */
function RaisedTile({
  label,
  value,
  lines,
  testID,
  share,
}: FundingFigure & { share: ReactElement | null }): JSX.Element {
  return (
    <View style={RAISED} testID={testID ?? undefined}>
      <GradientFill gradient="wash" />
      <Text role="eyebrow" tone="secondary">
        {label}
      </Text>
      <WordSpace />
      <View style={RAISED_LINE}>
        {value === null ? (
          <Tag variant="unknown" />
        ) : (
          <Text role={value.length > LARGE_MAX ? 'numeralTitle' : 'numeralDisplay'} tabular={true}>
            {value}
          </Text>
        )}
      </View>
      {lines.map((line) => (
        <View key={line} style={RAISED_LINE}>
          <WordSpace />
          <Text role="caption" tone="secondary" selectable={true}>
            {line}
          </Text>
        </View>
      ))}
      {share === null ? null : <View style={SHARE}>{share}</View>}
    </View>
  );
}

/** The period's amounts: what was raised over where it came from, each as it was sent. */
function Figures({
  figures,
  share,
}: {
  figures: NonNullable<FundingPeriodProps['figures']>;
  share: ReactElement | null;
}): JSX.Element {
  const { total, parts } = figures;
  // A long amount takes the whole row, so it never breaks inside a number.
  const wide = parts.length === 1 || parts.some(({ value }) => (value?.length ?? 0) > HALF_MAX);
  return (
    <View style={FIGURES}>
      {total === null ? null : <RaisedTile {...total} share={share} />}
      {parts.length === 0 ? null : (
        <FactTiles>
          {parts.map((part) => (
            <FactTile
              key={part.id}
              label={part.label}
              value={{ text: part.value, about: false }}
              valueRole="numeral"
              line={part.lines[0] ?? null}
              form={wide ? 'wide' : 'plain'}
              {...(part.testID === null ? {} : { testID: part.testID })}
            />
          ))}
        </FactTiles>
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
    barNote,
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
 * C-FundingPeriod: one two-year period of a person's funding. It leads with what was raised and
 * where it came from, each amount in number type with its sentence; then what the campaign did with
 * it; then the other totals as
 * sentences in the order given, then its groups: a heading, a card for each row, the one line a
 * group may carry, and "Show all" with its paging. A period that is not covered draws its one line
 * with its page and no such group. Where the money comes from stands under the totals, as it is
 * given. The groups of the scope follow the period's own. What others spent comes last, its totals
 * right over its rows, so money received and money spent by others never alternate. Nothing is
 * summed, sorted or moved between groups, and a group has no total.
 */
export function FundingPeriod({
  figures = null,
  share = null,
  totals,
  coverageLine,
  coverageLabel = null,
  coverageLink = null,
  gifts = null,
  campaign = null,
  historyLink = null,
  outside = null,
  outsideGroups = [],
  source = null,
  agrees = null,
  sources,
  scopeGroups,
  groups,
  testID,
}: FundingPeriodProps): JSX.Element {
  // A period that is not covered draws no group of its own; the scope's groups do not depend on it.
  const shown = [...(coverageLine === null ? groups : []), ...(scopeGroups ?? [])];
  // Keep direct links and held filings visible. Only summarize a period with totals.
  const preview =
    (figures !== null || totals.length > 0) &&
    shown.length > 0 &&
    shown.every(
      (group) =>
        group.uncheckedLine === null &&
        !group.noneLine?.underReview &&
        group.rows.every((row) => !row.focused && !row.underReview),
    );
  const toHistory =
    historyLink === null ? null : (
      <View style={LINK}>
        <Button variant="quiet" size="sm" {...historyLink} />
      </View>
    );
  const leads = figures !== null || gifts !== null || campaign !== null;
  const details = shown.map((group) => <FundingGroup key={group.id} group={group} />);
  return (
    <View style={PERIOD} testID={testID}>
      {!leads ? null : (
        <View style={FIGURES}>
          {figures === null ? null : <Figures figures={figures} share={share} />}
          {toHistory}
          {gifts === null ? null : <GiftFigures {...gifts} />}
          {campaign === null ? null : <CampaignMoney {...campaign} />}
          {source === null && agrees === null ? null : (
            <View>
              {source === null ? null : <SourceLine {...source} />}
              {agrees === null ? null : <SourceLine {...agrees} />}
            </View>
          )}
        </View>
      )}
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
        <View>
          {coverageLabel === null ? null : (
            <Text role="label" selectable={true}>
              {coverageLabel}
            </Text>
          )}
          <Text role="body" selectable={true}>
            {coverageLine}
          </Text>
          {coverageLink === null ? null : <SourceLine {...coverageLink} />}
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
